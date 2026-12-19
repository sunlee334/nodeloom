import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Asset } from '../../shared/model'

type GridProps<T> = {
  className?: 'assets' | 'studio-grid' | 'studio-list'
  items: T[]
  total?: number
  activeIndex?: number
  onEnd?: () => void
  children: (item: T, index: number) => ReactNode
}

export function smallThumb(asset: Asset) {
  return asset.thumb + '?size=small'
}

// The library uses auto-fill and Studio switches to a horizontal strip on narrow screens.
// Measure a real tile so each virtual row follows the CSS layout and browser zoom.
export function ImageGrid<T>({ className, items, total, activeIndex, onEnd, children }: GridProps<T>) {
  const grid = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState({ horizontal: false, columns: 1, stride: 0, gap: 0, size: 0 })
  const [row, setRow] = useState(0)
  const { horizontal, columns, stride, gap, size } = layout
  const rows = Math.ceil(items.length / columns)
  const first = Math.max(0, Math.min(rows - 1, row) - 1)
  const end = Math.min(rows, stride ? row + Math.ceil(size / stride) + 2 : 16)
  const empty = !items.length

  useLayoutEffect(() => {
    if (empty) return
    const el = grid.current!
    function measure() {
      const tile = el.querySelector(':scope > :not([aria-hidden])')
      if (!tile) return
      const css = getComputedStyle(el)
      const horizontal = css.display === 'flex'
      const gap = parseFloat(horizontal ? css.columnGap : css.rowGap)
      const rect = tile.getBoundingClientRect()
      setLayout({
        horizontal,
        columns: horizontal ? 1 : css.gridTemplateColumns.split(' ').length,
        stride: (horizontal ? rect.width : rect.height) + gap,
        size: horizontal ? el.clientWidth : el.clientHeight,
        gap,
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [empty])

  useLayoutEffect(() => {
    if (!stride) return
    const el = grid.current!
    const axis = horizontal ? 'scrollLeft' : 'scrollTop'
    if (activeIndex !== undefined) {
      const start = Math.floor(activeIndex / columns) * stride
      if (start < el[axis]) el[axis] = start
      else if (start + stride - gap > el[axis] + size) el[axis] = start + stride - gap - size
    }
    setRow(Math.floor(el[axis] / stride))
  }, [activeIndex, horizontal, columns, stride, gap, size])

  useEffect(() => {
    if (stride && end >= rows) onEnd?.()
  }, [end, rows, stride, onEnd])

  function spacer(count: number) {
    if (!count) return null
    const length = count * stride - gap
    return (
      <i
        aria-hidden
        style={horizontal ? { flex: '0 0 ' + length + 'px' } : { gridColumn: '1 / -1', height: length }}
      />
    )
  }

  const offset = first * columns
  return (
    <div
      ref={grid}
      className={className}
      data-total={total ?? items.length}
      style={{ overflowAnchor: 'none' }}
      onScroll={(e) => {
        const position = horizontal ? e.currentTarget.scrollLeft : e.currentTarget.scrollTop
        if (stride) setRow(Math.floor(Math.max(0, position) / stride))
      }}
    >
      {spacer(first)}
      {items.slice(offset, end * columns).map((item, i) => children(item, offset + i))}
      {spacer(rows - end)}
    </div>
  )
}
