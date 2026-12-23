import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { ReelInfo, ReelMedia, ReelRun } from '../../shared/reels.ts'
import { Problem } from '../jobs.ts'
import { atomic } from '../storage/transaction.ts'

export const uncertainMessage =
  '생성 접수를 확인하지 못했습니다. 다시 생성하기 전에 제공자의 작업 내역과 과금을 확인하세요.'

export function reelStore(db: DatabaseSync, dataDir: string) {
  const root = join(dataDir, 'reels')
  mkdirSync(root, { recursive: true, mode: 0o700 })
  db.exec(`
    CREATE TABLE IF NOT EXISTS reel_media (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS reel_runs (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  `)
  // One server owns a data directory. A missing receipt after a restart is not proof of non-delivery.
  db.prepare(
    `UPDATE reel_runs SET data=json_set(data,'$.state','uncertain','$.error',?)
    WHERE json_extract(data,'$.state')='submitting'`,
  ).run(uncertainMessage)

  function media(id: string): ReelMedia {
    const row = db.prepare('SELECT data FROM reel_media WHERE id=?').get(id)
    if (!row) throw new Problem(404, '영상을 찾지 못했습니다.')
    return JSON.parse(String(row.data))
  }

  function path(item: ReelMedia) {
    return join(root, item.id + (item.kind === 'music' ? '.m4a' : '.mp4'))
  }

  function file(id: string) {
    const info = media(id)
    const full = path(info)
    if (!existsSync(full)) throw new Problem(404, '로컬 미디어 파일을 찾지 못했습니다.')
    return { info, path: full }
  }

  async function stage<T>(work: (dir: string) => Promise<T>) {
    const dir = mkdtempSync(join(root, '.stage-'))
    try {
      return await work(dir)
    } finally {
      await rm(dir, { force: true, recursive: true, maxRetries: 2 })
    }
  }

  function run(id: string): ReelRun | undefined {
    const row = db.prepare('SELECT data FROM reel_runs WHERE id=?').get(id)
    return row ? JSON.parse(String(row.data)) : undefined
  }

  function reserve(value: ReelRun) {
    return (
      db.prepare('INSERT OR IGNORE INTO reel_runs(id,data) VALUES(?,?)').run(value.id, JSON.stringify(value))
        .changes === 1
    )
  }

  function update(value: ReelRun, from: 'submitting' | 'pending') {
    const updated = db
      .prepare(`UPDATE reel_runs SET data=? WHERE id=? AND json_extract(data,'$.state')=?`)
      .run(JSON.stringify(value), value.id, from)
    if (!updated.changes) throw new Problem(409, '작업 상태가 변경되었습니다. 다시 확인하세요.')
    return value
  }

  function publish(temp: string, info: ReelInfo, kind: ReelMedia['kind'], name: string, pending?: ReelRun) {
    const item: ReelMedia = { ...info, id: randomUUID(), kind, created: Date.now(), name }
    const target = path(item)
    renameSync(temp, target)
    try {
      atomic(db, () => {
        db.prepare('INSERT INTO reel_media(id,data) VALUES(?,?)').run(item.id, JSON.stringify(item))
        if (pending) update({ ...pending, state: 'done', result: item }, 'pending')
      })
    } catch (error) {
      rmSync(target, { force: true })
      throw error
    }
    return item
  }

  function catalog() {
    const media: ReelMedia[] = db
      .prepare('SELECT data FROM reel_media ORDER BY rowid DESC')
      .all()
      .map((r) => JSON.parse(String(r.data)))
    const runs: ReelRun[] = db
      .prepare('SELECT data FROM reel_runs ORDER BY rowid DESC')
      .all()
      .map((r) => JSON.parse(String(r.data)))
    return { media, runs }
  }

  return { media, file, stage, run, reserve, update, publish, catalog }
}
