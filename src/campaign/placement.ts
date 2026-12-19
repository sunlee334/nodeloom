export function placeAxis(frame: number, span: number, percent: number) {
  return Math.floor(((frame - span) * percent) / 100)
}
