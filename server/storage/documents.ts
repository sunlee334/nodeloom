import type { DatabaseSync } from 'node:sqlite'
import type { Asset, Canvas, Workspace } from '../../shared/model.ts'
import { applyChange, mergeFeed, type Change } from '../../shared/runtime.ts'
import { Problem } from '../jobs.ts'
import { atomic } from './transaction.ts'

type Receipt = { writer: string; sequence: number; base: string }
type Header = Omit<Workspace, 'canvases' | 'cursor'> & { order: string[]; receipt?: Receipt }

export function documents(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS workspace_head(id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS canvas_documents(id TEXT PRIMARY KEY, revision INTEGER NOT NULL, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS run_events(seq INTEGER PRIMARY KEY AUTOINCREMENT, run TEXT NOT NULL, node TEXT,
      state TEXT NOT NULL, patch TEXT, assets TEXT);
  `)
  const find = db.prepare('SELECT value FROM canvas_documents WHERE id=?')
  const upsert = db.prepare(`INSERT INTO canvas_documents VALUES (?,1,?)
    ON CONFLICT(id) DO UPDATE SET revision=revision+1,value=excluded.value WHERE value<>excluded.value`)
  const head = db.prepare('SELECT * FROM workspace_head WHERE id=1')
  const cursor = () => Number(db.prepare('SELECT IFNULL(MAX(seq),0) AS seq FROM run_events').get()!.seq)
  const revision = () => Number(head.get()?.revision ?? 0)
  const read = (id: string): Canvas | undefined => {
    const row = find.get(id)
    return row && JSON.parse(String(row.value))
  }
  function get(): Workspace | null {
    const row = head.get()
    if (!row) return null
    const { order, receipt: _receipt, ...header }: Header = JSON.parse(String(row.value))
    const canvases = order.map((id) => {
      const c = read(id)
      if (!c) throw new Problem(500, '저장된 작업공간의 형식을 확인할 수 없습니다.')
      return c
    })
    return { ...header, canvases, cursor: cursor() }
  }
  function changes(after: number) {
    const patches: Change[] = []
    const ids = new Set<string>()
    for (const row of db
      .prepare('SELECT patch, assets FROM run_events WHERE seq>? ORDER BY seq')
      .iterate(after)) {
      if (row.patch) patches.push(JSON.parse(String(row.patch)))
      if (row.assets) for (const id of JSON.parse(String(row.assets))) ids.add(id)
    }
    return { cursor: cursor(), changes: patches, ids: [...ids] }
  }
  function write(value: Workspace, receipt?: Receipt) {
    const { canvases, cursor: _cursor, ...metadata } = value
    const order = canvases.map((c) => c.id)
    if (new Set(order).size !== order.length || !order.includes(value.active))
      throw new Problem(400, '저장된 작업공간의 형식을 확인할 수 없습니다.')
    db.prepare(
      `INSERT INTO workspace_head VALUES(1,1,?)
      ON CONFLICT(id) DO UPDATE SET revision=revision+1,value=excluded.value`,
    ).run(JSON.stringify({ ...metadata, order, receipt }))
    for (const c of canvases) upsert.run(c.id, JSON.stringify(c))
    db.prepare('DELETE FROM canvas_documents WHERE id NOT IN (SELECT value FROM json_each(?))').run(
      JSON.stringify(order),
    )
  }
  function save(
    value: Workspace,
    create: boolean,
    expected: string | undefined,
    stamp?: Omit<Receipt, 'base'>,
    imported?: { check: (next: Workspace) => void; register: () => Asset[] },
  ) {
    return atomic(db, () => {
      const row = head.get()
      const current = Number(row?.revision ?? 0)
      if (create && current) throw new Problem(412, '다른 창에서 작업공간을 만들었습니다. 다시 열어 주세요.')
      const last: Receipt | undefined =
        stamp && row && expected !== String(current) ? JSON.parse(String(row.value)).receipt : undefined
      const followsLostReply =
        stamp &&
        last &&
        last.writer === stamp.writer &&
        last.base === expected &&
        last.sequence < stamp.sequence
      if (current && (value.cursor === undefined || (expected !== String(current) && !followsLostReply)))
        throw new Problem(409, '다른 창에서 변경했습니다. 저장 전에 다시 열어 주세요.')
      if (value.cursor !== undefined && value.cursor > cursor())
        throw new Problem(409, '작업 기록을 다시 열어 주세요.')
      const next = value.cursor === undefined ? value : mergeFeed(value, changes(value.cursor))
      imported?.check(next)
      write(next, stamp && expected ? { ...stamp, base: expected } : undefined)
      const assets = imported?.register()
      return { revision: current + 1, assets }
    })
  }
  function attach(patch: Change) {
    const c = read(patch.canvas)
    const row = head.get()
    if (!c || !row) return false
    const next = applyChange(c, patch, JSON.parse(String(row.value)).gpt)
    if (next === c) return false
    upsert.run(c.id, JSON.stringify(next))
    return true
  }
  const legacy = db.prepare('SELECT value FROM workspace WHERE id=1').get()?.value
  if (legacy && !head.get()) {
    atomic(db, () => {
      if (!head.get()) write(JSON.parse(String(legacy)))
    })
  }
  return { get, save, revision, changes, cursor, attach, previous: legacy ? String(legacy) : undefined }
}

export type Documents = ReturnType<typeof documents>
