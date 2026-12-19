import type { GPTChoice, GPTModel } from './model.ts'

export function resolveGPT(models: GPTModel[], defaults?: GPTChoice, choice?: GPTChoice) {
  const model =
    choice?.model || defaults?.model || models.find((item) => item.isDefault)?.id || models[0]?.id || ''
  const entry = models.find((item) => item.id === model)
  const effort =
    [choice?.effort, choice?.model ? undefined : defaults?.effort, 'xhigh'].find(
      (value) => value && entry?.efforts.includes(value),
    ) ??
    entry?.defaultEffort ??
    ''
  return { model, effort }
}
