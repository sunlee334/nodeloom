const pageSize = 8

export function sheetLayout(count: number, requested: number) {
  const pages = Math.ceil(count / pageSize)
  const page = Math.min(requested, pages - 1)
  const start = page * pageSize
  const end = Math.min(start + pageSize, count)
  const visible = end - start
  const columns = visible <= 3 ? visible : Math.ceil(visible / 2)
  return { pages, page, start, end, columns, rows: Math.ceil(visible / columns) }
}

export function pageForShot(index: number) {
  return Math.floor(index / pageSize)
}

export function sheetCell(index: number, columns: number) {
  return { column: index % columns, row: Math.floor(index / columns) }
}
