import { createHash, randomUUID } from 'node:crypto'
import { existsSync, linkSync, mkdirSync, unlinkSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { atomic } from './transaction.ts'
import { assetIndex } from './assetIndex.ts'
import sharp from 'sharp'
import type { Asset } from '../../shared/model.ts'
import { Problem } from '../jobs.ts'

type PortableAsset = Pick<Asset, 'id' | 'name' | 'created' | 'model' | 'prompt' | 'sample' | 'settings'> & {
  hash: string
}

const collision = (status = 409) => new Problem(status, '기존 이미지와 파일의 이미지가 일치하지 않습니다.')
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

function linkImage(source: string, path: string) {
  try {
    linkSync(source, path)
    return true
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error
    return false
  }
}

async function writeImage(path: string, data: Buffer) {
  if (existsSync(path)) return
  const temp = path + '.' + randomUUID()
  try {
    await writeFile(temp, data, { mode: 0o600 })
    linkImage(temp, path)
  } finally {
    await rm(temp, { force: true })
  }
}

export function library(db: DatabaseSync, dataDir: string) {
  const originals = join(dataDir, 'originals')
  const thumbs = join(dataDir, 'thumbnails')
  const grid = join(thumbs, 'grid-v1')
  for (const directory of [originals, thumbs]) mkdirSync(directory, { recursive: true, mode: 0o700 })
  db.exec(
    'CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, hash TEXT, format TEXT, bytes INTEGER, metadata TEXT)',
  )

  const { record, page } = assetIndex(db)
  function get(id: string) {
    const row = db.prepare('SELECT * FROM assets WHERE id = ?').get(id)
    if (!row) throw new Problem(404, '이미지를 찾지 못했습니다.')
    const asset: Asset = JSON.parse(String(row.metadata))
    const format = String(row.format)
    return {
      asset,
      hash: String(row.hash),
      format,
      bytes: Number(row.bytes),
      path: join(originals, row.hash + '.' + format),
      thumb: join(thumbs, row.hash + '.webp'),
    }
  }

  async function prepareImage(bytes: Buffer, hash: string) {
    const invalid = new Problem(
      400,
      '올바른 PNG, JPEG 또는 WebP 이미지가 필요합니다. 최대 32 메가픽셀까지 지원합니다.',
    )
    const image = sharp(bytes, { limitInputPixels: 32000000 })
    const { format, autoOrient, pages } = await image.metadata().catch(() => {
      throw invalid
    })
    if (!['png', 'jpeg', 'webp'].includes(format) || (pages ?? 1) > 1) throw invalid
    const preview = await image
      .autoOrient()
      .resize(640, 640, { fit: 'inside', withoutEnlargement: true })
      .webp()
      .toBuffer()
      .catch(() => {
        throw invalid
      })
    return {
      file: { hash, format, bytes: bytes.length, width: autoOrient.width, height: autoOrient.height },
      preview,
    }
  }

  type ImageFile = Awaited<ReturnType<typeof prepareImage>>['file']
  async function stageImage(stage: string, hash: string, bytes: Buffer) {
    const { file, preview } = await prepareImage(bytes, hash)
    const path = join(originals, hash + '.' + file.format)
    if (existsSync(path) && digest(await readFile(path)) !== hash) throw collision()
    await writeFile(join(stage, hash), bytes, { mode: 0o600 })
    await writeFile(join(stage, hash + '.thumb'), preview, { mode: 0o600 })
    return file
  }

  function linkBatch(stage: string, files: Iterable<ImageFile>) {
    const created: string[] = []
    try {
      for (const { hash, format } of files) {
        const original = join(originals, hash + '.' + format)
        const thumb = join(thumbs, hash + '.webp')
        if (linkImage(join(stage, hash), original)) created.push(original)
        if (linkImage(join(stage, hash + '.thumb'), thumb)) created.push(thumb)
      }
    } catch (error) {
      for (const path of created) unlinkSync(path)
      throw error
    }
  }

  function publish(file: ImageFile, info: Pick<Asset, 'id' | 'name'> & Partial<Asset>) {
    const { id } = info
    const url = '/api/assets/' + id
    const asset: Asset = {
      width: file.width,
      height: file.height,
      url,
      thumb: url + '/thumb',
      favorite: false,
      tags: [],
      folder: '',
      created: Date.now(),
      ...info,
    }
    const inserted = db
      .prepare('INSERT OR IGNORE INTO assets VALUES (?, ?, ?, ?, ?)')
      .run(id, file.hash, file.format, file.bytes, JSON.stringify(asset))
    if (inserted.changes) record(inserted.lastInsertRowid, asset)
    const saved = get(id)
    if (saved.hash !== file.hash) throw collision(422)
    return saved.asset
  }

  async function save(bytes: Buffer, filename: string, info: Partial<Asset> & { jobId?: string }) {
    const hash = digest(bytes)
    const id = info.model ? randomUUID() : (info.sample ? 'sample-' : '') + hash
    const existing = db.prepare('SELECT metadata FROM assets WHERE id = ?').get(id)
    if (existing) return JSON.parse(String(existing.metadata)) as Asset

    const name = filename.replace(/\.[^.]+$/, '') || '이미지'
    const stage = await mkdtemp(join(dataDir, '.upload-'))
    try {
      const file = await stageImage(stage, hash, bytes)
      return atomic(db, () => {
        const saved = publish(file, { id, name, ...info })
        linkBatch(stage, [file])
        return saved
      })
    } finally {
      await rm(stage, { recursive: true, force: true })
    }
  }

  async function prepareRestore(stage: string, rows: PortableAsset[], read: (hash: string) => Promise<Buffer>) {
    const files = new Map<string, ImageFile>()
    for (const { hash, id } of rows) {
      const prior = db.prepare('SELECT hash FROM assets WHERE id = ?').get(id)
      if (prior && prior.hash !== hash) throw collision()
      if (files.has(hash)) continue
      const bytes = await read(hash)
      if (digest(bytes) !== hash) throw new Problem(400, '캔버스에서 사용하는 이미지 원본을 확인할 수 없습니다.')
      files.set(hash, await stageImage(stage, hash, bytes))
    }

    function register() {
      const saved = rows.map(({ hash, ...info }) => publish(files.get(hash)!, info))
      linkBatch(stage, files.values())
      return saved
    }
    return { register, registerOnly: () => atomic(db, register) }
  }

  return {
    get,
    save,
    prepareRestore,
    page,
    async preview(thumb: string) {
      if(!existsSync(grid))mkdirSync(grid,{recursive:true,mode:0o700})
      const path = join(grid, basename(thumb))
      if (!existsSync(path))
        await writeImage(
          path,
          await sharp(thumb)
            .resize(240, 240, { fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 82 })
            .toBuffer(),
        )
      return path
    },
    resolve(ids: string[]) {
      return db
        .prepare('SELECT metadata FROM assets WHERE id IN (SELECT value FROM json_each(?))')
        .all(JSON.stringify(ids))
        .map((row) => JSON.parse(String(row.metadata)) as Asset)
    },
    list: () =>
      db
        .prepare('SELECT metadata FROM assets ORDER BY rowid DESC')
        .all()
        .map((row) => JSON.parse(String(row.metadata)) as Asset),
    update(id: string, changes: Partial<Asset>) {
      const asset = { ...get(id).asset, ...changes }
      atomic(db, () => {
        const row = db
          .prepare('UPDATE assets SET metadata = ? WHERE id = ? RETURNING rowid')
          .get(JSON.stringify(asset), id)!
        record(Number(row.rowid), asset)
      })
      return asset
    },
  }
}
