import { createHash, randomUUID } from 'node:crypto'
import { openAsBlob } from 'node:fs'
import { mkdtemp, open, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  BlobReader,
  type FileEntry,
  Uint8ArrayReader,
  Uint8ArrayWriter,
  ZipReader,
  ZipWriter,
} from '@zip.js/zip.js'
import express, { type Express } from 'express'
import multer from 'multer'
import { z } from 'zod'
import { availableCanvasName, canvasFilename, referencedAssets } from '../../shared/canvas.ts'
import { withoutInputCaches } from '../../shared/graph/engine.ts'
import type { Canvas, Workspace } from '../../shared/model.ts'
import { id, Problem } from '../jobs.ts'
import type { library } from './assets.ts'
import type { Documents } from './documents.ts'
import { canvas } from './history.ts'
import { fitsWorkspace, outputBytes, workspaceLimit } from './workspaceSize.ts'

export const archiveLimits = {
  file: 1024 ** 3,
  manifest: 64 * 1024 ** 2,
  image: 128 * 1024 ** 2,
  assets: 10_000,
}

export function inArchiveBudget(entries: number, total: number, bytes: number, manifest: boolean) {
  return (
    Number.isSafeInteger(entries) &&
    entries >= 0 &&
    entries < archiveLimits.assets + 1 &&
    Number.isSafeInteger(total) &&
    total >= 0 &&
    Number.isSafeInteger(bytes) &&
    bytes > 0 &&
    bytes <= (manifest ? archiveLimits.manifest : archiveLimits.image) &&
    total + bytes <= archiveLimits.file
  )
}

type Library = ReturnType<typeof library>
const invalid = () => new Problem(400, '캔버스 파일이 손상되었거나 지원하지 않는 형식입니다.')
const tooLarge = () => new Problem(413, '캔버스 파일의 용량 또는 이미지 수가 한도를 초과했습니다.')
const missing = () => new Problem(400, '캔버스에서 사용하는 이미지 원본을 확인할 수 없습니다.')

const block = canvas.shape.nodes.element.shape
const graphId = id.regex(/^[\p{L}\p{N}_:.-]+$/u).refine((value) => !Object.hasOwn(Object.prototype, value))
const size = z.number().positive().optional()
const dimensions = z.object({ width: size, height: size })
const selection = z.boolean().optional()
const document = canvas
  .safeExtend({
    name: z.string().trim().min(1),
    nodes: z.array(
      z.object({
        ...block,
        id: graphId,
        type: z.literal('block').default('block'),
        width: size,
        height: size,
        style: dimensions.optional(),
        selected: selection,
        previewAssetId: id.optional(),
        data: z.object({
          ...block.data.shape,
          role: z.string().optional(),
          omitLabel: z.boolean().optional(),
          pinnedInput: id.optional(),
          model: z.string().optional(),
          count: z.int().min(1).max(10).optional(),
          ratio: z.string().optional(),
          quality: z.string().optional(),
          collapsed: z.boolean().optional(),
          sample: z.boolean().optional(),
          signature: z.string().optional(),
          stale: z.boolean().optional(),
        }),
      }),
    ),
    edges: z.array(
      z.object({
        id: graphId,
        source: graphId,
        target: graphId,
        selected: selection,
        style: z
          .object({
            stroke: z
              .string()
              .regex(/^#[a-fA-F0-9]{6}$/)
              .optional(),
            strokeWidth: size,
          })
          .optional(),
      }),
    ),
  })
  .transform(({ versionId: _version, ...value }) => value)

const generatedId = z.uuid()
const descriptor = z
  .object({
    id,
    hash: z.string().regex(/^[a-f0-9]{64}$/),
    name: z.string(),
    created: z.int().nonnegative(),
    model: z.string().optional(),
    prompt: z.string().optional(),
    sample: z.boolean().optional(),
    settings: z.object({ ratio: z.string(), quality: z.string(), count: z.int().min(1).max(10) }).optional(),
  })
  .refine(
    (asset) =>
      asset.id === (asset.sample ? 'sample-' : '') + asset.hash || generatedId.safeParse(asset.id).success,
  )
const manifest = z.object({
  format: z.literal('nodeloom'),
  version: z.literal(1),
  canvas: document,
  assets: z.array(descriptor).max(archiveLimits.assets),
})

async function exportCanvas(path: string, data: Canvas, library: Library) {
  const ids = referencedAssets([data])
  if (ids.length > archiveLimits.assets) throw tooLarge()
  const originals = new Map<string, { path: string; bytes: number }>()
  const assets = ids.map((id) => {
    try {
      const { asset, hash, path, bytes } = library.get(id)
      originals.set(hash, { path, bytes })
      return descriptor.parse({ ...asset, hash })
    } catch {
      throw missing()
    }
  })
  const metadata = Buffer.from(JSON.stringify({ format: 'nodeloom', version: 1, canvas: data, assets }))
  if (!inArchiveBudget(0, 0, metadata.length, true)) throw tooLarge()
  const file = await open(path, 'wx', 0o600)
  try {
    const writer = new ZipWriter(new WritableStream({ write: (chunk) => file.writeFile(chunk) }), {
      level: 0,
      extendedTimestamp: false,
      useWebWorkers: false,
    })
    await writer.add('manifest.json', new Uint8ArrayReader(metadata))
    let total = metadata.length
    let entries = 1
    for (const [hash, source] of originals) {
      if (!inArchiveBudget(entries, total, source.bytes, false)) throw tooLarge()
      const original = await stat(source.path).catch(() => undefined)
      if (!original?.isFile() || original.size !== source.bytes) throw missing()
      const bytes = await readFile(source.path).catch(() => undefined)
      if (!bytes || createHash('sha256').update(bytes).digest('hex') !== hash) throw missing()
      await writer.add('assets/' + hash, new Uint8ArrayReader(bytes))
      entries++
      total += bytes.length
    }
    await writer.close()
    if ((await file.stat()).size > archiveLimits.file) throw tooLarge()
  } finally {
    await file.close()
  }
}

// zip.js reads the central directory in one slice before yielding entries. File data streams separately.
class ArchiveReader extends BlobReader {
  readUint8Array(offset: number, length: number) {
    if (length > 4 * 1024 ** 2) throw tooLarge()
    return super.readUint8Array(offset, length)
  }
}

function checkWorkspace(data: Canvas, current: Workspace | null = null) {
  current ??= { active: data.id, canvases: [], templates: [] }
  const name = availableCanvasName(current.canvases, data.name)
  const next = {
    ...current,
    active: data.id,
    cursor: undefined,
    canvases: [...current.canvases, { ...data, name }],
  }
  checkSize(next, current)
}

function checkSize(next: Workspace, current: Workspace | null) {
  const bytes = Buffer.byteLength(JSON.stringify({ ...next, cursor: undefined }))
  if (
    bytes > workspaceLimit &&
    !fitsWorkspace(bytes, outputBytes(next), Math.max(workspaceLimit, current ? outputBytes(current) : 0))
  ) {
    throw new Problem(413, '작업 데이터는 16MB까지 보낼 수 있습니다. 캔버스 크기를 줄이세요.')
  }
}

async function importCanvas(path: string, stage: string, library: Library, docs?: Documents) {
  const blob = await openAsBlob(path)
  if (blob.size > archiveLimits.file) throw tooLarge()
  const reader = new ZipReader(new ArchiveReader(blob), {
    strictness: 'strict',
    checkCrc32: true,
    checkOverlappingEntry: true,
    useWebWorkers: false,
  })
  try {
    const entries = new Map<string, FileEntry>()
    let total = 0
    for await (const entry of reader.getEntriesGenerator()) {
      const { filename, uncompressedSize: bytes } = entry
      const metadata = filename === 'manifest.json'
      if (
        entry.directory ||
        entry.symlink ||
        entry.encrypted ||
        entry.compressionMethod !== 0 ||
        entry.compressedSize !== bytes ||
        entries.has(filename) ||
        (!metadata && !/^assets\/[0-9a-f]{64}$/.test(filename))
      )
        throw invalid()
      if (!inArchiveBudget(entries.size, total, bytes, metadata)) throw tooLarge()
      total += bytes
      entries.set(filename, entry)
    }
    async function read(name: string) {
      const entry = entries.get(name)
      if (!entry) throw missing()
      const bytes = await entry.getData(new Uint8ArrayWriter())
      return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    }
    if (!entries.has('manifest.json')) throw invalid()
    const json = new TextDecoder('utf-8', { fatal: true }).decode(await read('manifest.json'))
    const { canvas, assets } = manifest.parse(JSON.parse(json))
    const refs = new Set(referencedAssets([canvas]))
    const hashes = new Set<string>()
    for (const { id, hash } of assets) {
      if (!refs.delete(id) || !entries.has('assets/' + hash)) throw invalid()
      hashes.add(hash)
    }
    if (refs.size || hashes.size + 1 !== entries.size) throw invalid()
    const copy = { ...canvas, id: randomUUID() }
    checkWorkspace(copy, docs?.get())
    const originals = await library.prepareRestore(stage, assets, (hash) => read('assets/' + hash))
    return { canvas: copy, originals }
  } catch (error) {
    if (error instanceof Problem) throw error
    if (error instanceof Error && ('syscall' in error || 'errcode' in error)) throw error
    throw invalid()
  } finally {
    await reader.close()
  }
}

export function installCanvasFiles(app: Express, dataDir: string, assets: Library, docs: Documents) {
  type Prepared = Awaited<ReturnType<typeof importCanvas>> & { dir: string; timer: NodeJS.Timeout }
  const pending = new Map<string, Prepared>()
  const cleanup = (dir: string) => rm(dir, { recursive: true, force: true })
  function take(id: string) {
    const entry = pending.get(id)
    if (entry) {
      clearTimeout(entry.timer)
      pending.delete(id)
    }
    return entry
  }
  async function discard(id: string) {
    const entry = take(id)
    if (entry) await cleanup(entry.dir)
  }
  async function temporary(run: (dir: string) => Promise<'pending' | void>) {
    const dir = await mkdtemp(join(dataDir, '.nodeloom-'))
    let retained = false
    try {
      retained = (await run(dir)) === 'pending'
    } finally {
      if (!retained) await cleanup(dir)
    }
  }
  app.post('/api/canvas/export', express.json({ limit: archiveLimits.manifest }), async (req, res) => {
    const data = withoutInputCaches(document.parse(req.body))
    checkWorkspace({ ...data, id: randomUUID() })
    await temporary(async (dir) => {
      const path = join(dir, 'canvas.nodeloom')
      await exportCanvas(path, data, assets)
      res.type('application/octet-stream')
      await new Promise<void>((resolve, reject) => {
        res.download('canvas.nodeloom', canvasFilename(data.name), { root: dir }, (error) =>
          error ? reject(error) : resolve(),
        )
      })
    })
  })
  app.post('/api/canvas/import', async (req, res) => {
    const prepare = z.literal('prepare').optional().parse(req.get('X-Canvas-Import')) !== undefined
    await temporary(async (dir) => {
      const upload = multer({
        dest: dir,
        limits: { files: 1, fields: 0, fileSize: archiveLimits.file + 1 },
      }).single('file')
      const path = await new Promise<string>((resolve, reject) =>
        upload(req, res, (error) => {
          if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE')
            return reject(tooLarge())
          if (error || !req.file) return reject(invalid())
          resolve(req.file.path)
        }),
      )
      const { canvas, originals } = await importCanvas(path, dir, assets, prepare ? undefined : docs)
      if (prepare) {
        if (res.destroyed) return
        await rm(path)
        const timer = setTimeout(() => void discard(canvas.id).catch(() => {}), 120_000).unref()
        pending.set(canvas.id, { canvas, originals, dir, timer })
        res.json({ canvas, prepared: true })
        return 'pending'
      }
      res.json({ canvas, assets: originals.registerOnly() })
    })
  })
  app.delete('/api/canvas/import/:id', async (req, res) => {
    await discard(req.params.id)
    res.sendStatus(204)
  })
  return (id: string) => {
    const entry = take(id)
    if (!entry) throw new Problem(410, '파일 열기 요청이 만료되었습니다. 파일을 다시 선택하세요.')
    return {
      check(next: Workspace) {
        const copy = next.canvases.find((c) => c.id === next.active)
        if (!copy || !isDeepStrictEqual(entry.canvas, { ...copy, name: entry.canvas.name })) throw invalid()
        checkSize(next, docs.get())
      },
      register: entry.originals.register,
      release: () => cleanup(entry.dir),
    }
  }
}
