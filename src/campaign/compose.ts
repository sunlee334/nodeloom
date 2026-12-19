import { placeAxis } from './placement'

export type Placement = { x: number; y: number; size: number }
export type Mask = { x: number; y: number; width: number; height: number }

export function compose(
  canvas: HTMLCanvasElement,
  artwork: HTMLImageElement,
  crop: number,
  product: HTMLImageElement | undefined,
  placement: Placement,
  masks: Mask[],
) {
  const context = canvas.getContext('2d')!
  const { width, height } = canvas
  const scale = Math.max(width / artwork.naturalWidth, height / artwork.naturalHeight)
  const w = width / scale
  const h = height / scale
  const left = ((artwork.naturalWidth - w) * crop) / 100
  const top = ((artwork.naturalHeight - h) * crop) / 100
  context.clearRect(0, 0, width, height)
  context.drawImage(artwork, left, top, w, h, 0, 0, width, height)
  if (!product) return

  const fit = (Math.min(width / product.naturalWidth, height / product.naturalHeight) * placement.size) / 100
  const spanX = Math.min(width, Math.max(1, Math.round(product.naturalWidth * fit)))
  const spanY = Math.min(height, Math.max(1, Math.round(product.naturalHeight * fit)))
  const x = placeAxis(width, spanX, placement.x)
  const y = placeAxis(height, spanY, placement.y)
  context.drawImage(product, x, y, spanX, spanY)
  if (!masks.length) return

  context.save()
  context.beginPath()
  for (const mask of masks) context.rect(mask.x, mask.y, mask.width, mask.height)
  context.clip()
  context.clearRect(0, 0, width, height)
  context.drawImage(artwork, left, top, w, h, 0, 0, width, height)
  context.restore()
}
