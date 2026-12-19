import type { Data } from '../../shared/model'

type Prompt = Pick<Data, 'text' | 'literalMentions'>

export function promptTokens({ text = '', literalMentions }: Prompt) {
  const literals = new Set(literalMentions)
  return text.split(/@\[([^\]]+)\]/g).map((part, index) => {
    if (index % 2 === 0) return { text: part }
    return { text: '@[' + part + ']', id: literals.has(part) ? undefined : part }
  })
}

export function mentionIds(prompt: Prompt) {
  return promptTokens(prompt).flatMap(({ id }) => (id ? [id] : []))
}
