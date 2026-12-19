import type { DatabaseSync } from 'node:sqlite'
import type { Asset } from '../../shared/model.ts'
import { atomic } from './transaction.ts'

export function assetIndex(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS asset_index(
      seq INTEGER PRIMARY KEY, term TEXT NOT NULL, favorite INTEGER, generated INTEGER, sample INTEGER);
    CREATE INDEX IF NOT EXISTS favorite_assets ON asset_index(favorite,seq);
    CREATE INDEX IF NOT EXISTS generated_assets ON asset_index(generated,seq);
    CREATE INDEX IF NOT EXISTS sample_assets ON asset_index(sample,seq);
  `)
  const index = db.prepare('INSERT OR REPLACE INTO asset_index VALUES(?,?,?,?,?)')
  function record(row: number | bigint, asset: Asset) {
    const term = [asset.name, asset.folder, ...(asset.tags ?? [])].join(' ').normalize().toLowerCase()
    index.run(
      row,
      term,
      Number(!!asset.favorite),
      Number(!!asset.model && !asset.sample),
      Number(!!asset.sample),
    )
  }
  const missing = db
    .prepare('SELECT rowid,metadata FROM assets WHERE rowid NOT IN (SELECT seq FROM asset_index)')
    .all()
  if (missing.length) {
    atomic(db, () => {
      for (const row of missing) record(Number(row.rowid), JSON.parse(String(row.metadata)))
    })
  }
  const filters = { all: '1', favorites: 'favorite=1', generated: 'generated=1', samples: 'sample=1' }
  function page(input: { search: string; filter: keyof typeof filters; cursor?: number }) {
    const term = input.search.trim().normalize().toLowerCase()
    const args = term ? [term] : []
    const where = filters[input.filter] + (term ? ' AND instr(term,?)>0' : '')
    const total = Number(db.prepare('SELECT COUNT(*) AS n FROM asset_index WHERE ' + where).get(...args)!.n)
    const rows = db
      .prepare(
        `SELECT seq,metadata FROM asset_index JOIN assets ON assets.rowid=seq
      WHERE ${where} AND seq<? ORDER BY seq DESC LIMIT 81`,
      )
      .all(...args, input.cursor ?? Number.MAX_SAFE_INTEGER)
    return {
      total,
      items: rows.slice(0, 80).map((row) => JSON.parse(String(row.metadata)) as Asset),
      next: rows.length > 80 ? String(rows[79].seq) : undefined,
    }
  }

  return { record, page }
}
