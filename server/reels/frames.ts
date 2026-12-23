export function frameAt(ms: number) {
  return Math.floor((ms * 30 + 500) / 1000)
}

export function framesForClip(beforeMs: number, durationMs: number) {
  return frameAt(beforeMs + durationMs) - frameAt(beforeMs)
}
