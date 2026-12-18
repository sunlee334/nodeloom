import { readFileSync } from 'node:fs'
import { findPackageJSON } from 'node:module'
import { dirname, join } from 'node:path'
import tf from '@tensorflow/tfjs'
import wasm from '@tensorflow/tfjs-backend-wasm'
import sharp from 'sharp'

const root = dirname(findPackageJSON('@upscalerjs/esrgan-slim', import.meta.url)!)
const dir = join(root, 'models/x2')
const { modelTopology, weightsManifest: [weights] } = JSON.parse(readFileSync(join(dir, 'model.json'), 'utf8'))
wasm.setThreadsCount(2)
await tf.setBackend('wasm')
const model = await tf.loadLayersModel(tf.io.fromMemory({
  modelTopology, weightSpecs: weights.weights, weightData: readFileSync(join(dir, weights.paths[0])).buffer,
}))

// Retain context around each tile so interior seams don't get zero-padded.
function* tiles(length: number) {
  for (let x = 0; x < length; x += 128) {
    const width = Math.min(128, length - x)
    const left = Math.max(0, x - 12)
    const right = Math.min(length, x + width + 12)
    yield { start: left, size: right - left, crop: 2 * (x - left), output: 2 * width }
  }
}

const source = sharp(process.argv[2], { limitInputPixels: 4194304 }).autoOrient()
const { data, info: { width, height } } = await source.clone().removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
const input = tf.tensor4d(new Uint8Array(data), [1, height, width, 3])
const rows: tf.Tensor[] = []
for (const y of tiles(height)) {
  const row: tf.Tensor[] = []
  for (const x of tiles(width)) {
    row.push(tf.tidy(() => {
      const tile = input.slice([0, y.start, x.start, 0], [1, y.size, x.size, 3])
      const scaled = model.predict(tile) as tf.Tensor
      return scaled.slice([0, y.crop, x.crop, 0], [1, y.output, x.output, 3]).clipByValue(0, 255).round()
    }))
  }
  rows.push(tf.concat(row, 2))
  tf.dispose(row)
}
const pixels = Uint8Array.from(tf.concat(rows, 1).dataSync())
const size = { width: width * 2, height: height * 2 }
const out = sharp(pixels, { raw: { ...size, channels: 3 } })
if ((await source.metadata()).hasAlpha) {
  const alpha = await source.resize(size).extractChannel('alpha').raw().toBuffer()
  out.joinChannel(alpha, { raw: { ...size, channels: 1 } })
}
process.stdout.write(await out.png().toBuffer())
