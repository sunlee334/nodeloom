import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader, ZipWriter } from '@zip.js/zip.js'
import sharp from 'sharp'
import { createApp } from '../../server/app.ts'
import { library } from '../../server/storage/assets.ts'
import { archiveLimits, inArchiveBudget } from '../../server/storage/portableCanvas.ts'
import { canvasFilename } from '../../shared/canvas.ts'
import type { Asset, Canvas, Data } from '../../shared/model.ts'

const image = (background: string) => sharp({ create: { width: 18, height: 12, channels: 3, background } })

async function instance(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'nodeloom-portable-'))
  const server = createApp(dir).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const db = new DatabaseSync(join(dir, 'nodeloom.sqlite'))
  t.after(async () => {
    db.close()
    await new Promise((resolve) => server.close(resolve))
    await rm(dir, { recursive: true, force: true })
  })
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/'
  return {
    dir,
    db,
    assets: library(db, dir),
    get: (path: string) => fetch(base + path),
    pack: (canvas: Canvas) =>
      fetch(base + 'canvas/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(canvas),
      }),
    discard: (ticket: string) => fetch(base + 'canvas/import/' + ticket, { method: 'DELETE' }),
    put: (value: unknown, revision: string, ticket?: string) =>
      fetch(base + 'workspace', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Workspace-Revision': revision,
          ...(ticket && { 'X-Canvas-Import': ticket }),
        },
        body: JSON.stringify(value),
      }),
    unpack(bytes: Uint8Array<ArrayBuffer>, mode?: string) {
      const body = new FormData()
      body.append('file', new Blob([bytes]), '화보.nodeloom')
      return fetch(base + 'canvas/import', {
        method: 'POST',
        body,
        headers: mode === undefined ? {} : { 'X-Canvas-Import': mode },
      })
    },
  }
}

function canvas(...data: Data[]): Canvas {
  return {
    id: 'old',
    project: '',
    name: '화보',
    versionId: 'local-version',
    viewport: { x: -8, y: 50, zoom: 0.82 },
    nodes: data.map((data, i) => ({ id: 'n' + i, type: 'block', data, position: { x: i * 100, y: i * 3 } })),
    edges: data.slice(1).map((_, i) => ({ id: 'e' + i, source: 'n' + i, target: 'n' + (i + 1) })),
  }
}

async function download(source: Awaited<ReturnType<typeof instance>>, input: Canvas) {
  const response = await source.pack(input)
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-disposition')!, /attachment;.*\.nodeloom/)
  assert.equal(response.headers.get('content-type'), 'application/octet-stream')
  return new Uint8Array(await response.arrayBuffer())
}

async function contents(bytes: Uint8Array<ArrayBuffer>) {
  const reader = new ZipReader(new Uint8ArrayReader(bytes))
  const entries = new Map<string, Uint8Array<ArrayBuffer>>()
  for (const entry of await reader.getEntries()) {
    assert.equal(entry.directory, false)
    entries.set(entry.filename, await entry.getData(new Uint8ArrayWriter(), { checkCrc32: true }))
  }
  await reader.close()
  return entries
}

async function encode(entries: Map<string, Uint8Array<ArrayBuffer>>, level = 0) {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { level })
  for (const [name, bytes] of entries) await writer.add(name, new Uint8ArrayReader(bytes))
  return writer.close()
}

test('a different library reopens every referenced original and selected result without a job', async (t) => {
  const source = await instance(t)
  const target = await instance(t)
  const original = await image('red').jpeg().toBuffer()
  const first = await source.assets.save(original, '얼굴.jpeg', {})
  const output = await image('blue').webp().toBuffer()
  const info = {
    model: 'abc',
    prompt: '눈',
    settings: { quality: 'high', ratio: '1:1', count: 2 },
    jobId: 'secret-job',
    cost: 123,
  }
  const result = await source.assets.save(output, '1', info)
  const other = await source.assets.save(output, '2', info)
  const [pinned, past, product, shot, partial] = await Promise.all(
    ['yellow', 'green', 'orange', 'black', 'white'].map(async (color) =>
      source.assets.save(await image(color).png().toBuffer(), color, {}),
    ),
  )
  const unused = await source.assets.save(await image('purple').png().toBuffer(), 'unrelated', {})
  const graph = canvas(
    { kind: 'image', title: '사진', assetId: first.id, product: { assetId: product.id, details: '가방' } },
    { kind: 'prompt', title: '설명', text: '@[n0] 눈', shotProductId: shot.id },
    {
      kind: 'generate',
      title: '생성',
      pinnedInput: pinned.id,
      batch: [result.id],
      selected: other.id,
      history: [past.id],
      signature: 'run',
      partial: { signature: 'run2', outputs: [[partial.id]] },
    },
    { kind: 'assistant', title: '텍스트', partial: { signature: 'analysis', outputs: [['not an asset']] } },
  )
  const file = await download(source, graph)
  const entries = await contents(file)
  assert.equal(entries.size, 8)
  const manifest = new TextDecoder().decode(entries.get('manifest.json'))
  for (const excluded of ['secret-job', 'local-version', '/api/assets', unused.id])
    assert.ok(!manifest.includes(excluded))
  const restored = await target.unpack(file)
  assert.equal(restored.status, 200)
  const { canvas: copy, assets }: { canvas: Canvas; assets: Asset[] } = await restored.json()
  assert.notEqual(copy.id, graph.id)
  delete graph.versionId
  assert.deepEqual(copy, { ...graph, id: copy.id })
  assert.equal(assets.length, 8)
  for (const item of assets) {
    assert.equal(item.url, '/api/assets/' + item.id)
    const src = await source.get('assets/' + item.id)
    const dst = await target.get('assets/' + item.id)
    assert.deepEqual(await dst.arrayBuffer(), await src.arrayBuffer())
    assert.equal((await target.get('assets/' + item.id + '/thumb')).status, 200)
  }
  const active = target.assets.get(other.id).asset
  assert.equal(active.prompt, info.prompt)
  assert.deepEqual(active.settings, info.settings)
  assert.equal(active.cost, undefined)
  target.assets.update(first.id, { name: 'local' })
  const again = await (await target.unpack(file)).json()
  assert.notEqual(again.canvas.id, copy.id)
  assert.equal(target.assets.get(first.id).asset.name, 'local')
  assert.equal(target.assets.list().length, 8)
  assert.equal(await (await target.get('workspace')).json(), null)
  assert.equal(target.db.prepare('SELECT count(*) AS n FROM jobs').get()!.n, 0)
})

test('deleting an image leaves its former Output empty in the file and the new library', async (t) => {
  const source = await instance(t)
  const target = await instance(t)
  const old = await source.assets.save(await image('red').png().toBuffer(), 'old.png', {})
  const graph = canvas({ kind: 'output', title: '출력', selected: old.id, batch: [old.id] })
  const file = await download(source, graph)
  const entries = await contents(file)
  assert.deepEqual([...entries.keys()], ['manifest.json'])
  assert.ok(!new TextDecoder().decode(entries.get('manifest.json')).includes(old.id))
  const restored = await target.unpack(file)
  assert.equal(restored.status, 200)
  assert.deepEqual((await restored.json()).canvas.nodes[0].data, { kind: 'output', title: '출력' })
  assert.deepEqual(target.assets.list(), [])
})

test('Compare and Output keep only selections passed through their current inputs', async (t) => {
  const source = await instance(t)
  const [first, second, past, removed] = await Promise.all(
    ['red', 'blue', 'green', 'purple'].map(async (color) =>
      source.assets.save(await image(color).png().toBuffer(), color, {}),
    ),
  )
  const graph = canvas(
    {
      kind: 'generate',
      title: '생성',
      mode: 'all',
      selected: first.id,
      batch: [first.id, second.id],
      history: [first.id, second.id, past.id],
    },
    { kind: 'compare', title: '비교', selected: second.id, batch: [removed.id, second.id] },
    { kind: 'compare', title: '비교 2', selected: second.id, batch: [second.id] },
    { kind: 'output', title: '출력', selected: second.id, batch: [second.id] },
  )
  for (const mode of ['all', 'auto'] as const) {
    graph.nodes[0].data.mode = mode
    const target = await instance(t)
    const file = await download(source, graph)
    const restored = await target.unpack(file)
    assert.equal(restored.status, 200)
    const { canvas: copy }: { canvas: Canvas } = await restored.json()
    assert.deepEqual(copy.nodes[0].data, graph.nodes[0].data)
    for (const { data } of copy.nodes.slice(1)) {
      assert.equal(data.selected, mode === 'all' ? second.id : undefined)
      assert.equal(data.batch, undefined)
    }
    assert.deepEqual(
      new Set(target.assets.list().map((item) => item.id)),
      new Set([first.id, second.id, past.id]),
    )
  }
})

test('a long Compare chain exports in reverse node order without losing the final selection', async (t) => {
  const source = await instance(t)
  const imageAsset = await source.assets.save(await image('red').png().toBuffer(), 'photo.png', {})
  const graph = canvas(
    { kind: 'image', title: '사진', assetId: imageAsset.id },
    ...Array.from({ length: 10_000 }, (): Data => ({
      kind: 'compare',
      title: '비교',
      selected: imageAsset.id,
    })),
  )
  graph.nodes.reverse()
  const entries = await contents(await download(source, graph))
  const { canvas: copy } = JSON.parse(new TextDecoder().decode(entries.get('manifest.json')))
  assert.equal(copy.nodes[0].id, graph.nodes[0].id)
  assert.equal(copy.nodes[0].data.selected, imageAsset.id)
})

test('an empty canvas and safe layout fields survive, untrusted display fields are removed', async (t) => {
  const app = await instance(t)
  const empty = await (await app.unpack(await download(app, canvas()))).json()
  assert.deepEqual(empty.assets, [])
  const graph = canvas({ kind: 'group', title: 'group' }, { kind: 'note', title: 'A' })
  graph.nodes[0].style = { width: 430, height: 360, backgroundImage: 'url(https://invalid.test)' }
  graph.nodes[1].parentId = 'n0'
  graph.edges[0].style = { stroke: '#123456', strokeWidth: 1.8 }
  const { canvas: copy } = await (await app.unpack(await download(app, graph))).json()
  assert.deepEqual(copy.nodes[0].style, { width: 430, height: 360 })
  assert.equal(copy.nodes[1].parentId, 'n0')
  assert.deepEqual(copy.edges, graph.edges)
})

test('invalid archives and missing originals cannot publish partial assets or overwrite a canvas', async (t) => {
  const app = await instance(t)
  const dest = await instance(t)
  const a = await app.assets.save(await image('red').png().toBuffer(), 'a.png', {})
  const b = await app.assets.save(await image('blue').png().toBuffer(), 'b.png', {})
  const graph = canvas(
    { kind: 'image', title: 'A', assetId: a.id },
    { kind: 'image', title: 'B', assetId: b.id },
  )
  const file = await download(app, graph)
  const entries = await contents(file)
  const manifest = JSON.parse(new TextDecoder().decode(entries.get('manifest.json')))
  const changed = (value: unknown) =>
    encode(new Map(entries).set('manifest.json', Buffer.from(JSON.stringify(value))))
  const cases = [
    file.slice(0, -5),
    await changed({ ...manifest, version: 2 }),
    await changed({ ...manifest, assets: [...manifest.assets, manifest.assets[0]] }),
    await changed({ ...manifest, canvas: { ...graph, nodes: [graph.nodes[0], graph.nodes[0]] } }),
    await changed({ ...manifest, canvas: { ...graph, edges: [{ id: 'x', source: 'n0', target: 'gone' }] } }),
    await encode(new Map([...entries].filter(([k]) => k !== 'assets/' + b.id))),
    await encode(new Map(entries).set('assets/' + b.id, Buffer.from('wrong'))),
    await encode(new Map(entries).set('extra', Buffer.from('x'))),
    await encode(entries, 6),
  ]
  for (const bad of cases) {
    assert.equal((await dest.unpack(bad)).status, 400)
    assert.deepEqual(dest.assets.list(), [])
  }
  assert.deepEqual(await readdir(join(dest.dir, 'originals')), [])
  assert.equal((await dest.pack(graph)).status, 400)
  await rm(app.assets.get(b.id).path)
  assert.equal((await app.pack(graph)).status, 400)
})

test('download names keep a single extension and stay within a filename component', () => {
  assert.equal(canvasFilename(' 여름/화보:01.nodeloom '), '여름_화보_01.nodeloom')
  assert.equal(canvasFilename('...'), 'canvas.nodeloom')
  assert.equal(canvasFilename('🧶'.repeat(70)), '🧶'.repeat(60) + '.nodeloom')
})

test('archive limits apply to entries, original sizes and their cumulative size', () => {
  const { file, image, manifest, assets } = archiveLimits
  assert.ok(inArchiveBudget(0, 0, manifest, true))
  assert.ok(inArchiveBudget(assets, file - image, image, false))
  for (const inputs of [
    [0, 0, manifest + 1, true],
    [0, 0, image + 1, false],
    [assets + 1, 0, 1, false],
    [1, file, 1, false],
    [1, file - image + 1, image, false],
    [0, 0, 0, true],
    [-1, 0, 1, true],
    [0, -1, 1, true],
    [0, 0, 1.5, false],
  ] as [number, number, number, boolean][])
    assert.equal(inArchiveBudget(...inputs), false)
})

test('a generated ID collision cannot replace an existing image or expose earlier rows', async (t) => {
  const app = await instance(t)
  const dest = await instance(t)
  const first = await app.assets.save(await image('green').png().toBuffer(), 'first.png', {})
  const result = await app.assets.save(await image('yellow').png().toBuffer(), 'result.png', {
    model: 'test',
  })
  const existing = await dest.assets.save(await image('blue').png().toBuffer(), 'existing.png', {
    model: 'test',
  })
  const graph = canvas(
    { kind: 'image', title: 'A', assetId: first.id },
    { kind: 'generate', title: 'B', batch: [result.id] },
  )
  const file = await download(app, graph)
  const entries = await contents(file)
  const text = new TextDecoder().decode(entries.get('manifest.json')!)
  entries.set('manifest.json', Buffer.from(text.replaceAll(result.id, existing.id)))
  assert.equal((await dest.unpack(await encode(entries))).status, 409)
  assert.deepEqual(dest.assets.list(), [existing])
  const both = await Promise.all([dest.unpack(file), dest.unpack(file)])
  assert.deepEqual(
    both.map((r) => r.status),
    [200, 200],
  )
  assert.equal(dest.assets.list().length, 3)
  assert.equal((await readdir(join(dest.dir, 'originals'))).length, 3)
})

async function rejectOversizedCopy(t: TestContext, graph: Canvas) {
  const source = await instance(t)
  const dest = await instance(t)
  const manifest = { format: 'nodeloom', version: 1, canvas: graph, assets: [] }
  const file = await encode(new Map([['manifest.json', Buffer.from(JSON.stringify(manifest))]]))
  assert.equal((await dest.unpack(file)).status, 413)
  assert.equal(await (await dest.get('workspace')).json(), null)
  const response = await source.pack(graph)
  const body = await response.text()
  assert.equal(response.status, 413)
  assert.match(body, /캔버스 크기를 줄이세요/)
}

test('a large manifest streams up to the editable limit including the new canvas ID', async (t) => {
  const source = await instance(t)
  const dest = await instance(t)
  const graph = canvas({ kind: 'note', title: 'N', text: '' })
  delete graph.versionId
  const id = crypto.randomUUID()
  const copy = { active: id, canvases: [{ ...graph, id }], templates: [] }
  const space = 16 * 1024 ** 2 - Buffer.byteLength(JSON.stringify(copy))
  graph.nodes[0].data.text = 'x'.repeat(space)
  assert.equal((await dest.unpack(await download(source, graph))).status, 200)
  graph.nodes[0].data.text += 'x'
  await rejectOversizedCopy(t, graph)
})

test('Merge results have a separate restore limit even when the source prompt fits', async (t) => {
  const source = await instance(t)
  const dest = await instance(t)
  const text = 'x'.repeat(3_500_000)
  const graph = canvas(
    { kind: 'prompt', title: 'P', text },
    ...Array.from({ length: 5 }, (): Data => ({ kind: 'merge', title: 'M', resultText: text })),
  )
  await rejectOversizedCopy(t, graph)
  graph.nodes.pop()
  graph.edges.pop()
  const file = await download(source, graph)
  assert.equal((await dest.unpack(file)).status, 200)
  const { canvas: copy } = await (await dest.unpack(file, 'prepare')).json()
  const next = { active: copy.id, canvases: [copy], templates: [] }
  assert.equal((await dest.put(next, '0', copy.id)).status, 200)
  const restored = await (await dest.get('workspace')).json()
  assert.equal(restored.canvases[0].nodes.at(-1).data.resultText.length, text.length)
})

for (const mode of ['other', '']) {
  test(`an unsupported import mode ${JSON.stringify(mode)} cannot register originals`, async (t) => {
    const src = await instance(t)
    const dst = await instance(t)
    const img = await src.assets.save(await image('blue').png().toBuffer(), 'photo.png', {})
    const file = await download(src, canvas({ kind: 'image', title: 'Reference', assetId: img.id }))
    const response = await dst.unpack(file, mode)
    assert.equal(response.status, 400)
    assert.deepEqual(dst.assets.list(), [])
    assert.deepEqual(await readdir(join(dst.dir, 'originals')), [])
    assert.deepEqual(await readdir(join(dst.dir, 'thumbnails')), [])
    assert.equal(await (await dst.get('workspace')).json(), null)
  })
}

test('a prepared copy registers originals only with its accepted workspace write', async (t) => {
  const src = await instance(t)
  const dst = await instance(t)
  const img = await src.assets.save(await image('blue').png().toBuffer(), 'photo.png', {})
  const file = await download(src, canvas({ kind: 'image', title: 'Reference', assetId: img.id }))
  const original = canvas()
  const before = { active: original.id, canvases: [original], templates: [], cursor: 0 }
  assert.equal((await dst.put(before, '0')).status, 200)
  const prepare = async () => {
    const res = await dst.unpack(file, 'prepare')
    assert.equal(res.status, 200)
    const { canvas: copy } = await res.json()
    const next = { ...before, active: copy.id, canvases: [original, copy] }
    assert.deepEqual(dst.assets.list(), [])
    assert.equal((await (await dst.get('workspace')).json()).active, original.id)
    return next
  }
  const cancelled = await prepare()
  assert.equal((await dst.discard(cancelled.active)).status, 204)
  assert.equal((await dst.put(cancelled, '1', cancelled.active)).status, 410)
  const changed = await prepare()
  changed.canvases[1].nodes = []
  assert.equal((await dst.put(changed, '1', changed.active)).status, 400)
  const stale = await prepare()
  assert.equal((await dst.put(stale, '0', stale.active)).status, 409)
  const big = await prepare()
  big.canvases[0] = canvas({ kind: 'note', title: 'x', text: 'x'.repeat(16 * 1024 ** 2) })
  assert.equal((await dst.put(big, '1', big.active)).status, 413)
  assert.equal((await dst.discard(big.active)).status, 204)
  const rejected = await prepare()
  dst.db.exec(
    "CREATE TRIGGER fail_edit BEFORE UPDATE ON workspace_head BEGIN SELECT RAISE(ABORT, 'disk error'); END",
  )
  assert.equal((await dst.put(rejected, '1', rejected.active)).status, 500)
  dst.db.exec('DROP TRIGGER fail_edit')
  assert.deepEqual(await readdir(join(dst.dir, 'originals')), [])
  assert.deepEqual(await readdir(join(dst.dir, 'thumbnails')), [])
  const next = await prepare()
  const response = await dst.put(next, '1', next.active)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('x-workspace-revision'), '2')
  assert.deepEqual(
    (await response.json()).assets.map((a: Asset) => a.id),
    [img.id],
  )
  assert.equal((await (await dst.get('workspace')).json()).active, next.active)
  assert.equal(dst.assets.get(img.id).asset.name, 'photo')
})

test('a failed thumbnail link removes only originals created by this import', async (t) => {
  const src = await instance(t)
  const dst = await instance(t)
  const oldBytes = await image('yellow').png().toBuffer()
  const existing = await dst.assets.save(oldBytes, 'kept.png', {})
  await src.assets.save(oldBytes, 'kept.png', {})
  const fresh = await src.assets.save(await image('purple').png().toBuffer(), 'fresh.png', {})
  const graph = canvas(
    { kind: 'image', title: 'fresh', assetId: fresh.id },
    { kind: 'image', title: 'kept', assetId: existing.id },
  )
  const file = await download(src, graph)
  const { canvas: copy } = await (await dst.unpack(file, 'prepare')).json()
  const oldPath = dst.assets.get(existing.id).path
  const before = await readdir(join(dst.dir, 'originals'))
  const thumbs = join(dst.dir, 'thumbnails')
  await rename(thumbs, thumbs + '-saved')
  await writeFile(thumbs, 'blocked')
  const response = await dst.put({ active: copy.id, canvases: [copy], templates: [] }, '0', copy.id)
  assert.equal(response.status, 500)
  assert.deepEqual(await readdir(join(dst.dir, 'originals')), before)
  assert.deepEqual(await readFile(oldPath), oldBytes)
  assert.deepEqual(dst.assets.list(), [existing])
  assert.equal(await (await dst.get('workspace')).json(), null)
})
