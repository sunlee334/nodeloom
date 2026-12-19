import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from '@playwright/test'
import sharp from 'sharp'

const [endpoint, count, mode] = process.argv.slice(2)
const trials = Number(count)
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint))
assert(Number.isInteger(trials) && trials > 0)
assert(mode === 'baseline' || mode === 'runtime')

async function json(path, body) {
  const response = await fetch(endpoint + path, {
    signal: AbortSignal.timeout(10000),
    ...(body && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  })
  assert.ok(response.ok, path)
  return response.json()
}

const { fixture, workers } = await json('/perf')
assert.equal(fixture, 'perf-100')
const workspace = await json('/api/workspace')
assert.equal(workspace.active, 'perf-100')
assert.equal(workspace.canvases[0].nodes.length, 100)
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || (existsSync(chrome) ? chrome : undefined),
})

async function version(generated) {
  const { canvases } = await json('/api/workspace')
  const canvas = canvases.find((c) => c.id === 'perf-100')
  const input = { id: crypto.randomUUID(), name: 'Trial', canvas }
  const start = performance.now()
  const saved = await json('/api/versions', input)
  const stored = performance.now()
  assert.equal(saved.id, input.id)
  const restored = await json('/api/versions/' + input.id)
  const end = performance.now()
  assert.deepEqual(restored, canvas)
  if (generated) {
    const { selected } = restored.nodes.find((n) => n.id === 'g-0').data
    const output = await fetch(endpoint + '/api/assets/' + selected, { signal: AbortSignal.timeout(10000) })
    assert.equal(output.status, 200)
    const pixel = await sharp(await output.arrayBuffer())
      .extract({ left: 0, top: 0, width: 1, height: 1 })
      .raw()
      .toBuffer()
    assert.deepEqual([...pixel], [generated % 256, (generated >> 8) % 256, 0])
  }
  return { save: stored - start, restore: end - stored }
}

async function run(page) {
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.querySelector('.nl-generate .gpt-picker select:enabled'))
  await page.locator('[data-id="g-0"] .nl-again').evaluate((button) => button.click())
  const ack = page.waitForResponse(
    (r) => r.url() === endpoint + '/api/runs' && r.request().method() === 'POST',
  )
  const start = await page
    .getByRole('dialog')
    .locator('button.solid:enabled')
    .evaluate((button) => {
      const timestamp = performance.now()
      button.click()
      return timestamp
    })
  const response = await ack
  assert.equal(response.status(), 202)
  const { id } = await response.json()
  assert.ok(id)
  const receipt = (await page.evaluate(() => performance.now())) - start
  for (let i = 0; i < 100; i++) {
    const { runs } = await json('/api/runs')
    const job = runs.find((r) => r.id === id)
    assert.ok(job)
    if (job.state === 'success') {
      const completion = (await page.evaluate(() => performance.now())) - start
      const { dispatch, generation, sinceGeneration } = await json('/perf')
      assert.ok(dispatch >= 0 && generation > 0 && sinceGeneration >= 0)
      return { receipt, completion, dispatch, generation, persistedBy: sinceGeneration }
    }
    assert(['running', 'waiting'].includes(job.state), job.state)
    await delay(25)
  }
  throw Error('The mock generation did not complete')
}

async function display(page, expectedCount) {
  await page.goto(endpoint, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => {
    const p = document.querySelector('.nl-prompt .nl-edit')
    return p?.isContentEditable && p.getBoundingClientRect().width > 0 && p.textContent === 'Study 0'
  })
  return page.evaluate(
    async ({ runtime, expectedCount }) => {
      const paint = () =>
        new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const wait = async (test) => {
        const start = performance.now()
        await paint()
        while (!test()) {
          if (performance.now() - start > 10000) throw Error('Fixture selection timed out')
          await new Promise(requestAnimationFrame)
        }
      }
      await paint()
      const edit = performance.now()
      const prompt = document.querySelector('.nl-prompt .nl-edit')
      prompt.focus()
      if (document.activeElement !== prompt) throw Error('Editor unavailable')
      const first = () => document.querySelector('.assets .photo span')?.textContent
      const total = () => Number(document.querySelector('.assets')?.dataset.total)
      const open = performance.now()
      document.querySelector('.library-btn').click()
      await wait(() => first() && (runtime ? total() === expectedCount : first() === 'Study 9999'))
      const library = performance.now() - open
      const latest = first()
      const rendered = document.querySelectorAll('.assets .photo').length
      if (runtime && rendered >= 10000) throw Error('All 10k images were mounted')
      const search = document.querySelector('.search input')
      async function query(value, expected, matches) {
        const start = performance.now()
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, value)
        search.dispatchEvent(new Event('input', { bubbles: true }))
        await wait(() => first() === expected)
        if (runtime && (value ? total() !== matches : total() !== expectedCount))
          throw Error('Incorrect search total')
        return performance.now() - start
      }
      const korean = await query('강', 'Study 9998', 5000)
      const searchTime = await query('Series 12', 'Study 9912', 100)
      const reset = await query('', latest)
      const start = performance.now()
      document.querySelector('.tabs button:nth-child(2)').click()
      await wait(() => first() === 'Study 9900')
      if (runtime && total() !== 100) throw Error('Incorrect favorite count')
      return {
        edit,
        library,
        rendered,
        korean,
        search: searchTime,
        reset,
        favorites: performance.now() - start,
      }
    },
    { runtime: mode === 'runtime', expectedCount },
  )
}

const results = []
try {
  for (let i = 0; i <= trials; i++) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push([r.status(), r.url()])
    })
    const before = await json('/perf')
    const sample = await display(page, 10000 + before.generated)
    const execution = mode === 'runtime' ? await run(page) : {}
    const { generated, completed, timestamp, cpuMs, peakMiB } = await json('/perf')
    assert.equal(generated, before.generated + Number(mode === 'runtime'))
    const transforms = completed - before.completed
    const transformsPerSecond = (transforms * 1000) / (timestamp - before.timestamp)
    const serverCpuCores = (cpuMs - before.cpuMs) / (timestamp - before.timestamp)
    const versions = await version(generated)
    if (workers > 0) assert.ok(transforms > 0)
    assert.deepEqual(errors, [])
    if (i > 0) {
      const result = {
        workers,
        transforms,
        transformsPerSecond,
        peakMiB,
        serverCpuCores,
        ...sample,
        ...execution,
        ...versions,
      }
      results.push(result)
      console.log(JSON.stringify(result))
    }
    await page.close()
  }
} finally {
  await browser.close()
}
const stats = {}
for (const key of Object.keys(results[0])) {
  const values = results.map((row) => row[key]).sort((a, b) => a - b)
  const median = (values[Math.floor((trials - 1) / 2)] + values[Math.floor(trials / 2)]) / 2
  stats[key] = [values[0], median, values[Math.ceil(trials * 0.95) - 1], values.at(-1)].map(
    (v) => +v.toFixed(2),
  )
}
console.error(JSON.stringify({ trials, errors: 0, timeouts: 0, minMedianP95Max: stats }))
