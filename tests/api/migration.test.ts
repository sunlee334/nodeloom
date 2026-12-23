import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import sharp from 'sharp'
import { migrate } from '../../server/storage/migration.ts'

async function fixture(t: TestContext) {
  const parent = fs.mkdtempSync(join(tmpdir(), 'nodeloom-migration-'))
  const source = join(parent, 'source')
  const target = join(parent, 'target')
  fs.mkdirSync(source)
  for (const folder of ['originals', 'thumbnails']) fs.mkdirSync(join(source, folder))
  const path = join(source, 'nodeloom.sqlite')
  const db = new DatabaseSync(path)
  t.after(() => {
    if (db.isOpen) db.close()
    fs.rmSync(parent, { recursive: true, force: true })
  })
  db.exec(
    'PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;' +
      'CREATE TABLE workspace(id INTEGER PRIMARY KEY, value TEXT);' +
      'CREATE TABLE assets(id TEXT PRIMARY KEY, hash TEXT, format TEXT, bytes INTEGER, metadata TEXT);' +
      "CREATE INDEX asset_job ON assets(json_extract(metadata, '$.jobId'));" +
      'CREATE TABLE jobs(id TEXT PRIMARY KEY, request TEXT, usage TEXT, reply TEXT);' +
      'CREATE TABLE job_snapshots(job TEXT PRIMARY KEY REFERENCES jobs(id), snapshot TEXT);' +
      'CREATE TABLE canvas_versions(id TEXT PRIMARY KEY, metadata TEXT, canvas TEXT);',
  )
  const png = await sharp({ create: { width: 18, height: 24, channels: 3, background: '#073F5C' } })
    .png()
    .toBuffer()
  const thumb = await sharp(png).webp().toBuffer()
  const hash = createHash('sha256').update(png).digest('hex')
  const original = join('originals', hash + '.png')
  const preview = join('thumbnails', hash + '.webp')
  fs.writeFileSync(join(source, original), png)
  fs.writeFileSync(join(source, preview), thumb)
  const input = { id: 'reference', name: '참고', sample: true }
  const output = { id: 'generated', name: 'Result', jobId: 'job' }
  for (const record of [input, output]) {
    db.prepare('INSERT INTO assets VALUES(?,?,?,?,?)').run(
      record.id,
      hash,
      'png',
      png.length,
      JSON.stringify(record),
    )
  }
  const canvas = {
    id: 'canvas',
    name: 'Before',
    project: 'Local',
    nodes: [
      { id: 'ref', data: { kind: 'image', title: '참고', assetId: input.id } },
      {
        id: 'g',
        data: {
          kind: 'generate',
          title: 'Generated',
          text: '@[ref]',
          selected: output.id,
          batch: [output.id],
        },
      },
    ],
    edges: [{ id: 'e', source: 'ref', target: 'g' }],
  }
  const gpt = { image: { model: 'gpt-test', effort: 'high' } }
  const workspace = { canvases: [canvas], active: canvas.id, templates: [{ ...canvas, id: 'template' }], gpt }
  db.prepare('INSERT INTO workspace VALUES (1,?)').run(JSON.stringify(workspace))
  const version = { id: 'v1', canvasId: canvas.id, preview: output.id }
  db.prepare('INSERT INTO canvas_versions VALUES (?,?,?)').run(
    version.id,
    JSON.stringify(version),
    JSON.stringify(canvas),
  )
  const request = {
    id: 'job',
    kind: 'generate',
    canvas: canvas.id,
    node: 'g',
    images: [input.id],
    ...gpt.image,
  }
  db.prepare('INSERT INTO jobs VALUES (?,?,?,?)').run(
    request.id,
    JSON.stringify(request),
    '{"provider":"chatgpt"}',
    JSON.stringify({ assets: [output] }),
  )
  db.prepare('INSERT INTO jobs VALUES (?,?,NULL,NULL)').run(
    'pending',
    JSON.stringify({ ...request, id: 'pending' }),
  )
  db.prepare('INSERT INTO job_snapshots VALUES (?,?)').run(request.id, JSON.stringify({ graph: canvas }))
  fs.writeFileSync(join(source, '.nodeloom-chatgpt.json'), 'private')
  fs.writeFileSync(join(source, 'auth.json'), 'private')
  return { source, target, path, db, original, preview, workspace, png, thumb }
}

test('CLI copies committed WAL rows, shared files, history and pending requests without credentials or source writes', async (t) => {
  const { source, target, path, original, preview, workspace, png, thumb, db } = await fixture(t)
  const main = fs.readFileSync(path),
    wal = fs.readFileSync(path + '-wal')
  const run = (...args: string[]) =>
    JSON.parse(
      execFileSync(process.execPath, ['server/migrate.ts', ...args, source, target], { encoding: 'utf8' }),
    )
  assert.equal(run('--check').status, 'checked')
  assert.equal(fs.existsSync(target), false)
  const result = run()
  assert.equal(result.status, 'copied')
  assert.equal(result.copied, 2)
  assert.equal(result.counts.jobs, 2)
  assert.equal(result.counts.assets, 2)
  assert.equal(result.counts.job_snapshots, 1)
  assert.equal(result.counts.canvas_versions, 1)
  assert.deepEqual(fs.readdirSync(target).sort(), ['nodeloom.sqlite', 'originals', 'thumbnails'])
  assert.deepEqual(fs.readFileSync(join(target, original)), png)
  assert.deepEqual(fs.readFileSync(join(target, preview)), thumb)
  assert.equal(run('--verify').fingerprint, result.fingerprint)
  assert.equal(run().status, 'verified')
  assert.deepEqual(fs.readFileSync(path), main)
  assert.deepEqual(fs.readFileSync(path + '-wal'), wal)
  db.close()
  const copy = new DatabaseSync(join(target, 'nodeloom.sqlite'))
  try {
    assert.deepEqual(JSON.parse(String(copy.prepare('SELECT value FROM workspace').get()?.value)), workspace)
    assert.equal(copy.prepare("SELECT reply FROM jobs WHERE id='pending'").get()?.reply, null)
    copy.exec("UPDATE workspace SET value='{}'")
  } finally {
    copy.close()
  }
  await assert.rejects(migrate(source, target), /database differs/)
  const old = new DatabaseSync(path, { readOnly: true })
  try {
    assert.deepEqual(JSON.parse(String(old.prepare('SELECT value FROM workspace').get()?.value)), workspace)
  } finally {
    old.close()
  }
})

test('a crash before publishing the staging marker permits a clean restart', async (t) => {
  const { source, target } = await fixture(t)
  const crash = spawnSync(process.execPath, [
    '--input-type=module',
    '-e',
    [
      "import fs from 'node:fs'",
      "import {migrate} from './server/storage/migration.ts'",
      'const write=fs.writeFileSync',
      "fs.writeFileSync=(...args)=>{if(typeof args[0]==='string' && args[0].endsWith('/origin')){write(args[0],'',args[2]);process.exit(42)}write(...args)}",
      'await migrate(process.argv[1],process.argv[2])',
    ].join('\n'),
    source,
    target,
  ])
  assert.equal(crash.status, 42, crash.stderr.toString())
  assert.equal(fs.existsSync(target), false)
  assert.equal((await migrate(source, target)).status, 'copied')
})

test('an interrupted copy resumes without publishing a partial directory or duplicating files', async (t) => {
  const { source, target } = await fixture(t)
  const crash = spawnSync(process.execPath, [
    '--input-type=module',
    '-e',
    [
      "import fs from 'node:fs'",
      "import {migrate} from './server/storage/migration.ts'",
      'const link=fs.linkSync',
      'fs.linkSync=(...args)=>{link(...args);process.exit(42)}',
      'await migrate(process.argv[1],process.argv[2])',
    ].join('\n'),
    source,
    target,
  ])
  assert.equal(crash.status, 42, crash.stderr.toString())
  assert.equal(fs.existsSync(target), false)
  const result = await migrate(source, target)
  assert.equal(result.status, 'copied')
  assert.equal('copied' in result && result.copied, 1)
  assert.equal((await migrate(source, target, 'verify')).status, 'verified')
})

test('corrupt data, broken references, unsafe paths and insufficient space block publication', async (t) => {
  const { source, target, db, workspace, png, original } = await fixture(t)
  await assert.rejects(migrate(source, source), /separate/)
  await assert.rejects(migrate(source, join(source, 'child')), /separate/)
  await assert.rejects(migrate(source, target, 'verify'), /directory/)
  const fake = t.mock.method(fs, 'statfsSync', () => ({ bavail: 0, bsize: 4096 }))
  await assert.rejects(migrate(source, target), /Insufficient/)
  fake.mock.restore()
  const save = () => db.prepare('UPDATE workspace SET value=?').run(JSON.stringify(workspace))
  workspace.canvases.push(workspace.canvases[0])
  save()
  await assert.rejects(migrate(source, target), /Duplicate canvas ID/)
  workspace.canvases.pop()
  workspace.canvases[0].edges[0].target = 'absent'
  save()
  await assert.rejects(migrate(source, target), /Disconnected edge/)
  workspace.canvases[0].edges[0].target = 'g'
  workspace.canvases[0].nodes[0].data.assetId = 'missing'
  save()
  await assert.rejects(migrate(source, target), /Missing asset reference/)
  workspace.canvases[0].nodes[0].data.assetId = 'reference'
  save()
  const image = join(source, original)
  fs.writeFileSync(image, Buffer.alloc(png.length))
  await assert.rejects(migrate(source, target), /Corrupt original/)
  fs.unlinkSync(image)
  fs.symlinkSync(join(source, 'auth.json'), image)
  await assert.rejects(migrate(source, target), /unsafe file/)
  fs.unlinkSync(image)
  await assert.rejects(migrate(source, target), /Missing asset/)
  assert.equal(fs.existsSync(target), false)
})

test('verification detects altered thumbnails and refuses hard-linked or redirected files', async (t) => {
  const { source, target, original, preview, thumb } = await fixture(t)
  await migrate(source, target)
  fs.writeFileSync(join(target, preview), Buffer.alloc(thumb.length))
  await assert.rejects(migrate(source, target, 'verify'), /Destination image differs/)
  fs.writeFileSync(join(target, preview), thumb)
  fs.unlinkSync(join(target, original))
  fs.linkSync(join(source, original), join(target, original))
  await assert.rejects(migrate(source, target, 'verify'), /shares a file/)
  fs.unlinkSync(join(target, original))
  fs.symlinkSync(join(source, original), join(target, original))
  await assert.rejects(migrate(source, target), /unsafe file/)
})

test('a late committed write blocks cutover and preserves the new value in the source', async (t) => {
  const { source, target, db } = await fixture(t)
  const link = fs.linkSync
  t.mock.method(fs, 'linkSync', (...args: Parameters<typeof fs.linkSync>) => {
    link(...args)
    db.exec("UPDATE jobs SET usage='{}' WHERE id='pending'")
  })
  await assert.rejects(migrate(source, target), /Source changed/)
  assert.equal(fs.existsSync(target), false)
  assert.equal(db.prepare("SELECT usage FROM jobs WHERE id='pending'").get()?.usage, '{}')
})

test('missing snapshot targets and foreign keys block cutover', async (t) => {
  const { source, target, db } = await fixture(t)
  db.prepare('UPDATE job_snapshots SET snapshot=?').run(JSON.stringify({ graph: { nodes: [], edges: [] } }))
  await assert.rejects(migrate(source, target), /Missing snapshot target/)
  db.exec("PRAGMA foreign_keys=OFF; DELETE FROM jobs WHERE id='job'")
  await assert.rejects(migrate(source, target), /Foreign key/)
  assert.equal(fs.existsSync(target), false)
})

test('migration checks the files registered by Reels studio and omits unrelated media and private staging files', async (t) => {
  const { source, target, db } = await fixture(t)
  const id = crypto.randomUUID()
  const song = crypto.randomUUID()
  const dir = join(source, 'reels')
  fs.mkdirSync(dir)
  fs.mkdirSync(join(dir, '.stage-stale'))
  fs.writeFileSync(join(dir, crypto.randomUUID() + '.mp4'), 'not registered')
  db.exec('CREATE TABLE reel_media (id TEXT PRIMARY KEY, data TEXT NOT NULL)')
  const insert = db.prepare('INSERT INTO reel_media VALUES(?,?)')
  insert.run(id, JSON.stringify({ id, kind: 'export' }))
  insert.run(song, JSON.stringify({ id: song, kind: 'music' }))
  const video = id + '.mp4',
    music = song + '.m4a'
  fs.writeFileSync(join(dir, video), 'movie')
  await assert.rejects(migrate(source, target, 'check'), /Missing/)
  fs.writeFileSync(join(dir, music), 'song')
  const result = await migrate(source, target)
  assert.equal('copied' in result && result.copied, 4)
  assert.deepEqual(fs.readdirSync(join(target, 'reels')).sort(), [video, music].sort())
  assert.equal((await migrate(source, target, 'verify')).status, 'verified')
  fs.writeFileSync(join(target, 'reels', video), 'wrong')
  await assert.rejects(migrate(source, target, 'verify'), /differs/)
})
