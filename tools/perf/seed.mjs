import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { crc32 } from 'node:zlib'
import sharp from 'sharp'

assert(process.argv.length === 3, 'Usage: node tools/perf/seed.mjs <new-directory>')
const dir = resolve(process.argv[2])
mkdirSync(dir, { mode: 0o700 })
for (const child of ['originals', 'thumbnails']) mkdirSync(join(dir, child))

// Each indexed PNG has one color. Reuse the compressed pixels and vary its palette.
const solid = (width, background) => sharp({ create: { width, height: width / 2, channels: 3, background } })
async function palette(width) {
  const template = await solid(width, '#637390').png({ palette: true, colours: 2, effort: 1 }).toBuffer()
  const offset = template.indexOf('PLTE')
  assert.equal(template.readUInt32BE(offset - 4), 3)
  return (rgb) => {
    const png = Buffer.from(template)
    png.set(rgb, offset + 4)
    png.writeUInt32BE(crc32(png.subarray(offset, offset + 7)), offset + 7)
    return png
  }
}

function workspace(ids) {
  const canvas = { id: 'perf-100', project: 'Synthetic', name: '100 nodes', nodes: [], edges: [] }
  for (let i = 0; i < 25; i++) {
    const x = (i % 5) * 1600
    const y = Math.floor(i / 5) * 900
    const output = ids[50 + i]
    const branch = [
      { kind: 'image', title: 'Reference ' + i, assetId: ids[i] },
      { kind: 'prompt', title: 'Prompt ' + i, text: 'Study ' + i },
      {
        kind: 'generate',
        title: 'Generator ' + i,
        mode: 'auto',
        ratio: '1:1',
        count: 1,
        quality: 'medium',
        sample: true,
        batch: [output],
        selected: output,
      },
      { kind: 'output', title: 'Output ' + i },
    ]
    const keys = ['r-', 'p-', 'g-', 'o-'].map((k) => k + i)
    branch.forEach((data, j) => {
      const id = keys[j]
      canvas.nodes.push({ id, type: 'block', position: { x: x + j * 380, y }, data })
      if (j) canvas.edges.push({ id: 'edge-' + id, source: keys[j - 1], target: id })
    })
  }
  return { active: canvas.id, canvases: [canvas], templates: [] }
}

const image = await Promise.all([palette(2048), palette(4096)])
const hashes = []
const thumbs = new Set()
const db = new DatabaseSync(join(dir, 'nodeloom.sqlite'))
// Pre-migration on purpose. This database is input to both server versions.
db.exec(`
  CREATE TABLE workspace (id INTEGER PRIMARY KEY, value TEXT);
  CREATE TABLE assets (id TEXT PRIMARY KEY, hash TEXT, format TEXT, bytes INTEGER, metadata TEXT);
  CREATE TABLE jobs (
    id TEXT PRIMARY KEY, created INTEGER NOT NULL, canvas TEXT NOT NULL, node TEXT NOT NULL,
    request TEXT NOT NULL, rates TEXT, usage TEXT, cost REAL, reply TEXT, error TEXT, status INTEGER
  );
  CREATE TABLE job_snapshots (
    job TEXT PRIMARY KEY REFERENCES jobs(id), project TEXT NOT NULL, canvasName TEXT NOT NULL, snapshot TEXT NOT NULL
  );
  CREATE TABLE canvas_versions (id TEXT PRIMARY KEY, metadata TEXT NOT NULL, canvas TEXT NOT NULL);
  BEGIN;
`)
const add = db.prepare('INSERT INTO assets VALUES (?,?,?,?,?)')
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
for (let i = 0; i < 10000; i++) {
  const rgb = [(i * 103) % 256, (i * 19) % 256, i >> 8]
  const width = i % 2 ? 4096 : 2048
  const [r, g, b] = rgb
  const bytes = image[i % 2](rgb)
  const preview = await solid(640, { r, g, b }).webp({ lossless: true, effort: 0 }).toBuffer()
  const id = digest(bytes)
  hashes.push(id)
  thumbs.add(digest(preview))
  writeFileSync(join(dir, 'originals', id + '.png'), bytes, { flag: 'wx' })
  writeFileSync(join(dir, 'thumbnails', id + '.webp'), preview, { flag: 'wx' })
  const url = '/api/assets/' + id
  const asset = {
    id,
    name: 'Study ' + i,
    width,
    height: width / 2,
    url,
    thumb: url + '/thumb',
    favorite: i % 100 === 0,
    tags: ['nature', i % 2 ? '산' : '강'],
    folder: 'Series ' + (i % 100),
    created: 1700000000000 + i,
  }
  add.run(id, id, 'png', bytes.length, JSON.stringify(asset))
  if (i < 2 || i >= 9998) {
    for (const data of [bytes, preview]) {
      const source = sharp(data)
      assert.equal((await source.metadata()).width, data === preview ? 640 : width)
      const pixel = await source.extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer()
      assert.deepEqual([...pixel], rgb)
    }
  }
}
assert.equal(thumbs.size, 10000)
const value = workspace(hashes)
db.prepare('INSERT INTO workspace VALUES (1, ?)').run(JSON.stringify(value))
db.exec('COMMIT')
db.close()
console.log(
  JSON.stringify({
    dir,
    images: hashes.length,
    thumbnails: thumbs.size,
    nodes: value.canvases[0].nodes.length,
  }),
)
