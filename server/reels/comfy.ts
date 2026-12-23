import { readFileSync, statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { reelModes, type ReelMode } from '../../shared/reels.ts'
import type { JsonRequest, VideoProvider } from './engines.ts'

const workflow = z.record(
  z.string(),
  z.object({ class_type: z.string().min(1), inputs: z.record(z.string(), z.unknown()) }),
)
const historyEntry = z.object({
  status: z.object({ status_str: z.enum(['success', 'error']), completed: z.boolean() }),
  outputs: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
})
const videoFile = z.object({
  filename: z.string().regex(/^[^/\\:\0]+\.mp4$/i),
  type: z.literal('output'),
  subfolder: z
    .string()
    .default('')
    .refine(
      (value) =>
        !value.split(/[/\\]/).some((part) => part === '..' || part === '.') && !/^[\\/]|[:\0]/.test(value),
    ),
})

function localUrl() {
  const url = URL.parse(process.env.NODELOOM_COMFY_URL || 'http://127.0.0.1:8188')
  if (
    !url ||
    url.protocol !== 'http:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  )
    return
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1'
  if (url.hostname === '127.0.0.1' || url.hostname === '[::1]') return url.origin
}

function loadWorkflows(directory?: string) {
  const templates = new Map<ReelMode, z.infer<typeof workflow>>()
  if (!directory || !isAbsolute(directory)) return templates
  for (const mode of reelModes) {
    try {
      const path = join(directory, mode + '.json')
      const stat = statSync(path)
      if (!stat.isFile() || stat.size > 1024 * 1024) continue
      const nodes = workflow.parse(JSON.parse(readFileSync(path, 'utf8')))
      const values = new Set(Object.values(nodes).flatMap((node) => Object.values(node.inputs)))
      if (['{{video}}', '{{face}}', '{{body}}', '{{prompt}}'].every((key) => values.has(key)))
        templates.set(mode, nodes)
    } catch {
      continue
    }
  }
  return templates
}

export function comfyEngine(json: JsonRequest): VideoProvider {
  const root = localUrl()
  const templates = loadWorkflows(root ? process.env.NODELOOM_COMFY_WORKFLOWS : undefined)
  async function upload(file: File) {
    const body = new FormData()
    body.append('image', file)
    body.append('type', 'input')
    const reply = await json(root + '/upload/image', { method: 'POST', body })
    return z
      .object({ name: z.literal(file.name), type: z.literal('input'), subfolder: z.literal('') })
      .parse(reply).name
  }
  return {
    modes: [...templates.keys()],
    async prepare({ draft, instruction }, files) {
      const prompt = structuredClone(templates.get(draft.mode)!)
      const slots = new Map<string, string | number>([
        ['{{video}}', await upload(files.video)],
        ['{{face}}', await upload(files.face)],
        ['{{body}}', await upload(files.body)],
        ['{{prompt}}', instruction],
        ['{{duration}}', (draft.endMs - draft.startMs) / 1000],
      ])
      for (const { inputs } of Object.values(prompt)) {
        for (const [key, value] of Object.entries(inputs)) {
          if (typeof value === 'string' && slots.has(value)) inputs[key] = slots.get(value)
        }
      }
      return async () => {
        const result = await json(root + '/prompt', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt }),
        })
        return z.object({ prompt_id: z.string() }).parse(result).prompt_id
      }
    },
    async poll(id) {
      const history = z.record(z.string(), z.unknown()).parse(await json(root + '/history/' + id))
      if (!Object.hasOwn(history, id)) return 'pending'
      const { status, outputs } = historyEntry.parse(history[id])
      if (status.status_str === 'error') return 'failed'
      if (!status.completed) return 'pending'
      for (const item of Object.values(outputs ?? {})) {
        for (const group of [item.images, item.videos, item.gifs]) {
          if (!Array.isArray(group)) continue
          for (const candidate of group) {
            const video = videoFile.safeParse(candidate)
            if (video.success) return new URL(root + '/view?' + new URLSearchParams(video.data))
          }
        }
      }
      return 'failed'
    },
  }
}
