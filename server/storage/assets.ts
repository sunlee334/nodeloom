import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { link, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import sharp from 'sharp'
import type { Asset } from '../../shared/model.ts'
import { Problem } from '../jobs.ts'

async function writeImage(path: string, data: Buffer) {
  if (existsSync(path)) return
  const temp = path + '.' + randomUUID()
  try {
    await writeFile(temp, data, { mode: 0o600 })
    await link(temp, path)
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error
  } finally {
    await rm(temp, { force: true })
  }
}

export function library(db: DatabaseSync, dataDir: string) {
  const originals = join(dataDir, 'originals')
  const thumbs = join(dataDir, 'thumbnails')
  for (const directory of [originals, thumbs]) mkdirSync(directory, { recursive: true, mode: 0o700 })
  db.exec('CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, hash TEXT, format TEXT, bytes INTEGER, metadata TEXT)')

  function get(id: string) {
    const row = db.prepare('SELECT * FROM assets WHERE id = ?').get(id)
    if (!row) throw new Problem(404, '이미지를 찾지 못했습니다.')
    const asset: Asset = JSON.parse(String(row.metadata))
    const format = String(row.format)
    return {
      asset, format, bytes: Number(row.bytes),
      path: join(originals, row.hash + '.' + format),
      thumb: join(thumbs, row.hash + '.webp'),
    }
  }

  async function save(bytes: Buffer, filename: string, info: Partial<Asset> & { jobId?: string }) {
    const hash = createHash('sha256').update(bytes).digest('hex')
    const id = info.model ? randomUUID() : (info.sample ? 'sample-' : '') + hash
    const existing = db.prepare('SELECT metadata FROM assets WHERE id = ?').get(id)
    if (existing) return JSON.parse(String(existing.metadata)) as Asset

    const invalid = new Problem(400, '올바른 PNG, JPEG 또는 WebP 이미지가 필요합니다. 최대 32 메가픽셀까지 지원합니다.')
    const image = sharp(bytes, { limitInputPixels: 32000000 })
    const { format, autoOrient, pages } = await image.metadata().catch(() => { throw invalid })
    if (!['png', 'jpeg', 'webp'].includes(format) || (pages ?? 1) > 1) throw invalid
    const preview = await image.autoOrient().resize(640, 640, { fit: 'inside', withoutEnlargement: true })
      .webp().toBuffer().catch(() => { throw invalid })
    await writeImage(join(originals, hash + '.' + format), bytes)
    await writeImage(join(thumbs, hash + '.webp'), preview)

    const url = '/api/assets/' + id
    const asset: Asset = {
      id, name: filename.replace(/\.[^.]+$/, '') || '이미지',
      width: autoOrient.width, height: autoOrient.height, url, thumb: url + '/thumb',
      favorite: false, tags: [], folder: '', created: Date.now(), ...info,
    }
    db.prepare('INSERT OR IGNORE INTO assets VALUES (?, ?, ?, ?, ?)')
      .run(id, hash, format, bytes.length, JSON.stringify(asset))
    return get(id).asset
  }

  return {
    get, save,
    list: () => db.prepare('SELECT metadata FROM assets ORDER BY rowid DESC').all()
      .map(row => JSON.parse(String(row.metadata)) as Asset),
    update(id: string, changes: Partial<Asset>) {
      const asset = { ...get(id).asset, ...changes }
      db.prepare('UPDATE assets SET metadata = ? WHERE id = ?').run(JSON.stringify(asset), id)
      return asset
    },
  }
}
