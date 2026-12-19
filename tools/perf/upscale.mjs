import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import sharp from 'sharp'

// Instrument a copy in memory to keep timing out of the production worker.
const source = readFileSync('server/upscale.ts', 'utf8')
function mark(text, statement) {
  if (!text.includes(statement)) throw Error('Worker changed: ' + statement)
  return text
}
const measured = mark(source, 'const scaled = model.predict(tile)')
  .replace('const root =', 'let inference=0; const loaded=performance.now();const root =')
  .replace('const source =', 'const ready=performance.now();const source =')
  .replace('const rows:', 'const decoded=performance.now();const rows:')
  .replace(
    'const scaled = model.predict(tile) as tf.Tensor',
    'const start=performance.now();const scaled = model.predict(tile) as tf.Tensor; inference+=performance.now()-start',
  )
  .replace('const pixels =', 'const tiled=performance.now();const pixels =')
  .replace('const size =', 'const assembled=performance.now();const size =')
  .replace(
    'process.stdout.write(await out.png().toBuffer())',
    'const png=await out.png().toBuffer();console.error(JSON.stringify({load:ready-loaded,decode:decoded-ready,inference,tiles:tiled-decoded-inference,assemble:assembled-tiled,encode:performance.now()-assembled}));process.stdout.write(png)',
  )
const path = resolve(process.argv[2])
const { width, height } = await sharp(path).metadata()
const hashes = new Set()
for (let round = 0; round < 4; round++) {
  const start = performance.now()
  const result = spawnSync(
    process.execPath,
    ['--input-type=module-typescript', '-e', measured, 'worker', path],
    { maxBuffer: 96 * 1024 ** 2 },
  )
  const total = performance.now() - start
  if (result.status !== 0) throw new Error(result.stderr.toString())
  const data = JSON.parse(result.stderr.toString().trim().split('\n').at(-1))
  const output = await sharp(result.stdout).metadata()
  hashes.add(createHash('sha256').update(result.stdout).digest('hex'))
  if (output.width !== width * 2 || output.height !== height * 2 || hashes.size !== 1)
    throw Error('Image mismatch')
  console.log(JSON.stringify({ round, width, height, total, ...data }))
}
