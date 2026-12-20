import { t } from '../i18n.ts'
import type { Block, Canvas, Data, GPTDefaults, GPTModel, Graph, Job, Kind, Phase, Reply, Scope } from '../model'
import { resolveGPT } from '../gpt.ts'
import type { RunJob } from '../history'
import { promptTokens } from './mentions.ts'
import { facePriority, faceRole, naturalPhoto } from './guidance.ts'
import { campaignIdentity, campaignInstruction, generationGuidance, isAdReview, missingCampaignReferences, shotProductIssue } from './campaign.ts'
import { nodeCatalog } from './nodeTypes.ts'
import { estimateJob } from '../price.ts'

export type RunOptions = { scope: Scope; ids: string[]; force?: boolean }

export function capturesInputGraph(data: Data) {
  return data.kind === 'generate' || data.kind === 'upscale' || isAdReview(data) ||
    (data.kind === 'analyze' && data.character === 'reference')
}

type Hooks = {
  signal: AbortSignal
  phase: (id: string, phase: Phase) => void
  patch: (id: string, change: Partial<Data>) => void
  job: (request: RunJob) => Promise<Reply>
  choose: (id: string, ids: string[]) => Promise<string>
}
type Request = Omit<Job, 'id' | 'canvas' | 'node'>

export function withModels(canvas: Canvas, models: GPTModel[], defaults?: GPTDefaults): Canvas {
  if (!models.length) return canvas
  const nodes = canvas.nodes.map(node => {
    const { data } = node
    if (!['generate', 'assistant', 'analyze'].includes(data.kind)) return node
    const choice = resolveGPT(models, data.kind === 'generate' ? defaults?.image : defaults?.text, data.gpt)
    return { ...node, data: { ...data, ...choice } }
  })
  return { ...canvas, nodes }
}

function compatible(source: Kind, target: Kind) {
  const { output } = nodeCatalog[source]
  const { input } = nodeCatalog[target]
  return !!output && (input === 'both' || input === output)
}

function reachable(graph: Graph, ids: string[], reverse = false) {
  const adjacent = new Map<string, string[]>()
  for (const edge of graph.edges) {
    const [a, b] = reverse ? [edge.target, edge.source] : [edge.source, edge.target]
    if (!adjacent.has(a)) adjacent.set(a, [])
    adjacent.get(a)?.push(b)
  }
  const seen = new Set(ids)
  for (const id of seen) {
    for (const next of adjacent.get(id) ?? []) seen.add(next)
  }
  return seen
}

export function canLink(graph: Graph, source: string, target: string): boolean {
  const a = graph.nodes.find(node => node.id === source)
  const b = graph.nodes.find(node => node.id === target)
  return !!a && !!b && compatible(a.data.kind, b.data.kind)
    && !graph.edges.some(edge => edge.source === source && edge.target === target)
    && !reachable(graph, [target]).has(source)
}

export function invalidate(graph: Graph, ids: string[]): Graph {
  const stale = reachable(graph, ids)
  const nodes = graph.nodes.map(node => stale.has(node.id)
    ? { ...node, data: { ...node.data, stale: true } } : node)
  return { ...graph, nodes }
}

export class GraphError extends Error {}

export class InputError extends GraphError {
  readonly node: Block
  constructor(node: Block, reason: string) {
    super(`「${node.data.title}」 ${reason}`)
    this.node = node
  }
}

function index(graph: Graph) {
  const nodes = new Map(graph.nodes.map(node => [node.id, { ...node, data: { ...node.data } }]))
  const parents = new Map<string, Block[]>()
  for (const { source, target } of graph.edges) {
    const parent = nodes.get(source)
    if (!parent) continue
    if (!parents.has(target)) parents.set(target, [])
    parents.get(target)?.push(parent)
  }
  return { graph, nodes, parents, pendingChoices: new Map<string, string[]>() }
}

type Index = ReturnType<typeof index>

function runPath({ graph, nodes }: Index, target: string): Graph {
  const included = reachable(graph, [target], true)
  for (const id of included) {
    const group = nodes.get(id)?.parentId
    if (group) included.add(group)
  }
  const snapshot = structuredClone({
    nodes: [...nodes.values()].filter(node => included.has(node.id)),
    edges: graph.edges.filter(edge => included.has(edge.source) && included.has(edge.target))
  })
  // An unavailable upstream model may still supply a previously generated result.
  for (const { data } of snapshot.nodes) if (data.effort === '') delete data.effort
  return snapshot
}

function order(options: RunOptions, { graph, nodes, parents }: Index) {
  const roots = new Set(options.ids)
  for (const id of roots) {
    if (nodes.get(id)?.data.kind === 'group') {
      for (const node of nodes.values()) if (node.parentId === id) roots.add(node.id)
    }
  }
  const wanted = options.scope === 'all' ? new Set(nodes.keys())
    : options.scope === 'until' || options.scope === 'from'
      ? reachable(graph, [...roots], options.scope === 'until') : roots
  for (const { source, target } of graph.edges) {
    const a = nodes.get(source)
    const b = nodes.get(target)
    if (!a || !b) throw new GraphError(t('삭제된 노드의 연결선을 확인해 주세요.', 'Check for connections to deleted nodes.'))
    if (!compatible(a.data.kind, b.data.kind)) throw new InputError(b, t('연결할 수 없는 입력입니다.', 'This input is incompatible.'))
  }
  const visiting = new Set<string>()
  const done = new Set<string>()
  const result: Block[] = []
  function visit(node: Block) {
    if (visiting.has(node.id)) throw new InputError(node, t('순환 연결을 해제해 주세요.', 'Remove the loop in the graph.'))
    if (done.has(node.id)) return
    visiting.add(node.id)
    for (const parent of parents.get(node.id) ?? []) visit(parent)
    visiting.delete(node.id)
    done.add(node.id)
    if (wanted.has(node.id) && !['group', 'note'].includes(node.data.kind)) result.push(node)
  }
  for (const node of nodes.values()) visit(node)
  if (!result.length) throw new GraphError(t('실행할 노드를 선택해 주세요.', 'Select nodes to run.'))
  return result
}

export function dependencies(graph: Graph, options: RunOptions) {
  const context = index(graph)
  const steps = order(options, context)
  const included = new Set(steps.map(n => n.id))
  return steps.map(({ id }) => ({
    id, parents: [...reachable(graph, [id], true)].filter(parent => parent !== id && included.has(parent)),
  }))
}

function allResults(data: Data) {
  return data.kind === 'upscale' || (data.kind === 'generate' && data.mode === 'all')
}

export function isBatchSource(data: Data) {
  return allResults(data) && (data.kind === 'generate' || (data.batch?.length ?? 0) > 1)
}

function outgoing({ id, data }: Block, parents: Index['parents'], choices: Map<string, string[]>): string[] {
  const known = choices.get(id)
  if (known) return known
  if (data.kind === 'compare') {
    const { selected } = data
    choices.set(id, [])
    if (!selected || !parents.get(id)?.some(parent => outgoing(parent, parents, choices).includes(selected))) return []
    choices.set(id, [selected])
    return [selected]
  }
  if (allResults(data)) return data.batch ?? []
  const first = data.kind === 'image' ? data.assetId : data.selected ??
    (data.kind === 'generate' && data.mode !== 'select' ? data.batch?.[0] : undefined)
  return first ? [first] : []
}

type Reference = { source: Block; ids: string[] }
type Part = ReturnType<typeof promptTokens>

function collect(
  { parents, pendingChoices }: Index,
  target: Block,
  strict: boolean,
  choices = new Map(pendingChoices),
) {
  const refs = new Map<string, Reference>()
  const parts: Part[] = []
  const shots = new Map<Part, Block>()
  const seen = new Set<string>()
  function read(node: Block) {
    if (seen.has(node.id)) return
    seen.add(node.id)
    const incoming = parents.get(node.id) ?? []
    for (const parent of incoming) {
      const { kind, resultText } = parent.data
      if (kind === 'prompt' || kind === 'merge') {
        read(parent)
      } else if (nodeCatalog[kind].output === 'text') {
        if (strict && !resultText) throw new InputError(parent, t('먼저 이 노드를 실행해 주세요.', 'Run this node first.'))
        if (resultText) parts.push([{ text: resultText }])
      } else {
        const ids = outgoing(parent, parents, choices)
        if (strict && !ids.length) throw new InputError(parent, t('먼저 이미지를 추가하거나 결과를 선택해 주세요.', 'Add an image or select a result first.'))
        refs.set(parent.id, { source: parent, ids })
      }
    }
    const text = node.data.text?.trim()
      || (node.data.kind === 'analyze' ? '이미지의 특징을 한국어로 자세히 설명해 주세요.' : '')
    if (!text) return
    const tokens = promptTokens({ text, literalMentions: node.data.literalMentions })
    if (node.data.shotProductId) shots.set(tokens, node)
    if (strict) {
      for (const { id } of tokens) {
        if (id && !incoming.some(parent => parent.id === id && nodeCatalog[parent.data.kind].output === 'image')) {
          throw new InputError(node, t('이미지 멘션의 연결이 끊어졌습니다. 다시 연결해 주세요.', 'Reconnect the image mentioned in the prompt.'))
        }
      }
    }
    parts.push(tokens)
  }
  read(target)
  const ordered = [...refs.values()]
  let blockedShot: ReturnType<typeof shotProductIssue>
  let rebindSource: string | undefined
  if (shots.size && target.data.kind !== 'prompt' && target.data.kind !== 'merge') {
    const sources = ordered.map(({ source }) => source.data)
    for (const [tokens, node] of shots) {
      const issue = shotProductIssue(node.data, sources)
      if (!issue) continue
      parts.splice(parts.indexOf(tokens), 1)
      if (!blockedShot) {
        blockedShot = issue
        rebindSource = node.id
      }
    }
  }
  const pin = target.data.pinnedInput
  if (pin) {
    const ref = ordered.find(({ source, ids }) => isBatchSource(source.data) && ids.includes(pin))
    if (ref) ref.ids = [pin]
    else if (strict) throw new InputError(target, t('복원한 입력 이미지가 변경되었습니다. 입력 고정을 해제해 주세요.', 'The restored input image has changed. Unpin the input.'))
  }
  const guidance = target.data.kind === 'generate' && parts.length ? generationGuidance(target.data) : undefined
  const campaign = target.data.kind === 'generate' && target.data.campaign === true
  const warning = blockedShot?.warning ??
    (campaign || isAdReview(target.data)
      ? missingCampaignReferences(ordered.map(({ source }) => source.data), target.data.kind)
      : undefined)
  if (strict && warning) throw new InputError(target, warning)
  return { refs: ordered, parts, guidance, campaign, warning, rebindProduct: blockedShot?.rebindProduct, rebindSource }
}

function compile({ refs, parts, guidance, campaign }: ReturnType<typeof collect>, lane?: { ref: Reference; id: string }) {
  const images = new Map<string, number>()
  const labels = new Map<string, string>()
  const faces = new Set<number>()
  for (const ref of refs) {
    const { id, data } = ref.source
    const face = guidance?.facePriority && faceRole.test(data.role ?? '') && (!campaign || data.preserve?.identity !== false)
    const ids = ref === lane?.ref ? [lane.id] : ref.ids
    const positions: number[] = []
    for (const asset of ids) {
      const position = images.get(asset) ?? images.size + 1
      images.set(asset, position)
      positions.push(position)
      if (face) faces.add(position)
    }
    if (positions.length) {
      const role = data.role ? ` · ${data.role}` : ''
      labels.set(id, `@${data.title} (이미지 ${positions.join(', ')}${role})`)
    }
  }
  const mentioned = new Set<string>()
  const lines = parts.map(tokens => tokens.map(({ text, id }) => {
    if (!id) return text
    mentioned.add(id)
    return labels.get(id) ?? text
  }).join(''))
  for (const { source } of refs) {
    const label = labels.get(source.id)
    if (!label || source.data.kind !== 'image') continue
    const instruction = campaign && campaignInstruction(source.data)
    if (instruction) lines.push(`${label} ${instruction}`)
    else if (!source.data.omitLabel && !mentioned.has(source.id)) lines.push(label)
  }
  if (faces.size || guidance?.naturalPhoto) {
    const existing = lines.flatMap(text => text.split(/\r?\n/))
    const identity = faces.size ? (campaign ? campaignIdentity(faces) : facePriority(faces)) : undefined
    if (identity && !existing.includes(identity)) lines.unshift(identity)
    if (guidance?.naturalPhoto && !existing.includes(naturalPhoto)) lines.push(naturalPhoto)
  }
  return { images: [...images.keys()], text: lines.join('\n') }
}

function inputReferences(graph: Graph, id: string) {
  const context = index(graph)
  const node = context.nodes.get(id)
  return node ? collect(context, node, false).refs : []
}

export function repeatedImageInput(graph: Graph, id: string, lane?: { node: string; asset: string }) {
  const inputs = inputReferences(graph, id).flatMap(({ source, ids }) =>
    source.id === lane?.node ? [lane.asset] : ids,
  )
  return new Set(inputs).size !== inputs.length
}

export function imageInputs(graph: Graph, id: string) {
  return inputReferences(graph, id)
    .filter(({ source, ids }) => source.data.kind === 'image' && ids.length)
    .map(({ source }) => source)
}

export function inputs(graph: Graph, id: string) {
  const context = index(graph)
  const node = context.nodes.get(id)
  if (!node) return { images: [], text: '' }
  return compile(collect(context, node, false))
}

export function withoutInputCaches(canvas: Canvas): Canvas {
  const context = index(canvas)
  const choices = new Map<string, string[]>()
  const nodes = [...context.nodes.values()]
  const pending = nodes.map(node => ({ node, ready: false }))
  while (pending.length) {
    const { node, ready } = pending.pop()!
    const { kind, selected } = node.data
    if (kind !== 'output' && kind !== 'compare') continue
    if (!ready) {
      if (choices.has(node.id)) continue
      delete node.data.batch
      choices.set(node.id, [])
      if (!selected) continue
      pending.push({ node, ready: true })
      for (const parent of context.parents.get(node.id) ?? []) {
        if (parent.data.kind === 'compare') pending.push({ node: parent, ready: false })
      }
      continue
    }
    const { refs } = collect(context, node, false, choices)
    if (selected && refs.some(({ ids }) => ids.includes(selected))) choices.set(node.id, [selected])
    else delete node.data.selected
  }
  return { ...canvas, nodes }
}

function inputPlan(context: Index, node: Block, strict: boolean, widths?: Map<string, number>) {
  const { kind } = node.data
  const content = collect(context, node, strict)
  const combined = compile(content)
  const variable = ['generate', 'analyze', 'upscale'].includes(kind)
    ? content.refs.filter(({ source }) => isBatchSource(source.data) || (widths?.get(source.id) ?? 1) > 1)
    : []
  const stream = variable.length === 1 ? variable[0] : undefined
  function at(index: number) {
    const input = stream?.ids.length ? compile(content, { ref: stream, id: stream.ids[index] }) : combined
    return { images: kind === 'assistant' ? [] : input.images, text: kind === 'upscale' ? '' : input.text }
  }
  return {
    combined, warning: content.warning, rebindProduct: content.rebindProduct, rebindSource: content.rebindSource,
    hasPrompt: content.parts.length > 0, multipleStreams: variable.length > 1,
    stream, count: stream?.ids.length || 1, at
  }
}

export function requestPreview(graph: Graph, id: string, requested = 0) {
  const context = index(graph)
  const node = context.nodes.get(id)
  if (!node) return { images: [], text: '', index: 0, count: 1 }
  const plan = inputPlan(context, node, false)
  const selected = Number.isInteger(requested) && requested >= 0 && requested < plan.count ? requested : 0
  return {
    ...plan.at(selected), index: selected, count: plan.count,
    ...(plan.warning && { warning: plan.warning }),
    ...(plan.rebindProduct && { rebindProduct: plan.rebindProduct, rebindSource: plan.rebindSource }),
  }
}

function prepare(context: Index, node: Block, force = false, widths = new Map<string, number>()) {
  const { data } = node
  const { kind } = data
  const plan = inputPlan(context, node, true, widths)
  const { text, images } = plan.combined
  const change: Partial<Data> = { stale: false }
  const jobs: Request[] = []
  if (kind === 'image' && !data.assetId) throw new InputError(node, t('이미지를 추가해 주세요.', 'Add an image.'))
  if (['compare', 'upscale', 'analyze', 'output'].includes(kind) && !images.length) {
    throw new InputError(node, t('이미지를 연결해 주세요.', 'Connect an image.'))
  }
  if (kind === 'merge') change.resultText = text
  if (kind === 'output' || kind === 'compare') {
    change.batch = images
    change.selected = data.selected && images.includes(data.selected) ? data.selected
      : kind === 'output' ? images[0] : undefined
  }
  if (kind !== 'generate' && kind !== 'upscale' && kind !== 'assistant' && kind !== 'analyze') {
    return { change, jobs, repeat: 1 }
  }
  const count = data.count ?? 1
  if (kind === 'generate' && (!Number.isInteger(count) || count < 1 || count > 10)) {
    throw new InputError(node, t('생성 수는 1장부터 10장까지 선택해 주세요.', 'Choose between 1 and 10 images.'))
  }
  if ((kind === 'generate' || kind === 'assistant') && !plan.hasPrompt) {
    throw new InputError(node, t('프롬프트를 입력해 주세요.', 'Enter a prompt.'))
  }
  if (plan.multipleStreams) {
    throw new InputError(node, t('여러 All 출력을 함께 쓸 수 없습니다. 한 곳을 제외하고 한 장씩 선택해 주세요.', 'Only one input can use All. Select a single image for each other input.'))
  }
  const { stream } = plan
  const repeat = stream ? widths.get(stream.source.id) ?? 1 : 1
  for (let i = 0; i < plan.count; i++) {
    const { text: prompt, images } = plan.at(i)
    if (kind === 'upscale' && images.length !== 1) throw new InputError(node, t('확대할 이미지를 한 장씩 연결해 주세요.', 'Connect one image at a time for upscaling.'))
    if (images.length > 16) throw new InputError(node, t('한 번에 최대 16장의 이미지를 사용할 수 있습니다.', 'Use up to 16 images per request.'))
    if (prompt.length > 32000) throw new InputError(node, t('프롬프트는 32,000자까지 입력할 수 있습니다.', 'Keep the prompt within 32,000 characters.'))
    const base = { prompt, images, model: data.model,
      ...(images.length && kind!=='upscale' && data.optimizeReferences && {optimizeReferences:true}), ...(data.effort && { effort: data.effort }) }
    if (kind === 'generate') {
      jobs.push({ ...base, kind, count, quality: data.quality ?? 'medium', ratio: data.ratio ?? '1:1' })
    } else if (kind === 'assistant' || kind === 'analyze' || kind === 'upscale') {
      jobs.push({ ...base, kind })
    }
  }
  const signature = JSON.stringify(jobs)
  const hasResult = kind === 'generate' || kind === 'upscale' ? data.batch?.length : data.resultText
  const completed = !force && data.partial?.signature === signature ? data.partial.outputs : []
  if (!force && !completed.length && hasResult && (data.sample ? !data.stale : signature === data.signature)) {
    return { change, jobs: [], repeat: 1 }
  }
  if (data.effort === '') throw new InputError(node, t('선택한 GPT가 목록에 없습니다. 모델을 다시 선택하세요.', 'The selected GPT is unavailable. Choose another model.'))
  return {
    change: { ...change, signature, sample: false, partial: undefined },
    jobs: jobs.slice(completed.length), repeat, completed, stream
  }
}

export function restoredSignature(graph: Graph, target: Block, job: Job) {
  const { jobs, change } = prepare(index(graph), target, true)
  const [request] = jobs
  if (
    jobs.length !== 1 ||
    request.prompt.trim() !== job.prompt.trim() ||
    request.images.length !== job.images.length ||
    request.images.some((id, i) => id !== job.images[i])
  ) throw new Error(t('사용한 입력과 저장된 경로가 다릅니다. 생성 설정만 복원해 주세요.', 'The inputs differ from the saved workflow. Restore settings only.'))
  return change.signature
}

function needsChoice(data: Data) {
  return !data.selected && (data.kind === 'compare' || (data.kind === 'generate' && data.mode === 'select'))
}

function markDescendants(context: Index, id: string, notify?: (id: string) => void) {
  for (const child of reachable(context.graph, [id])) {
    const target = context.nodes.get(child)
    if (child !== id && target && !target.data.stale) {
      target.data.stale = true
      notify?.(child)
    }
  }
}

export function estimate(graph: Graph, options: RunOptions, models?: GPTModel[]) {
  const context = index(graph)
  const widths = new Map<string, number>()
  const total = { images: 0, requests: 0, cost: 0 }
  for (const node of order(options, context)) {
    const { change, jobs, repeat, completed = [] } = prepare(context, node, options.force, widths)
    Object.assign(node.data, change)
    const data = node.data
    if (jobs.length || needsChoice(data)) markDescendants(context, node.id)
    for (const job of jobs) {
      if (job.kind !== 'upscale' && job.images.length && models?.find((model) => model.id === job.model)?.vision === false)
        throw new InputError(node, t('이미지 입력을 지원하는 모델을 선택하세요.', 'Choose a model that supports image input.'))
      total.requests += repeat
      if (job.kind === 'generate') total.images += (job.count ?? 1) * repeat
      total.cost += estimateJob(job) * repeat
    }
    if (!Number.isSafeInteger(total.images) || !Number.isSafeInteger(total.requests)) {
      throw new InputError(node, t('예상 작업 수가 너무 많습니다. All 출력을 줄여 주세요.', 'Too many tasks. Reduce the number of All outputs.'))
    }
    // Represent an unknown batch by one distinct input and its multiplicity.
    const pending = `\0${node.id}`
    if (jobs.length) {
      if (data.kind === 'generate' || data.kind === 'upscale') {
        data.batch = [pending]
        data.selected = pending
        if (allResults(data)) widths.set(node.id, completed.flat().length + jobs.length * repeat * (jobs[0].count ?? 1))
      } else {
        data.resultText = pending
      }
    }
    if (needsChoice(data)) context.pendingChoices.set(node.id, [pending])
  }
  return total
}

async function interruptible<T>(signal: AbortSignal, start: () => Promise<T>) {
  signal.throwIfAborted()
  let rejectStop: (reason: unknown) => void
  const stop = new Promise<never>((_, reject) => { rejectStop = reject })
  const cancel = () => rejectStop(signal.reason)
  signal.addEventListener('abort', cancel, { once: true })
  try {
    return await Promise.race([start(), stop])
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

const running = new Set<string>()

export async function run(canvas: Canvas, options: RunOptions, hooks: Hooks, lock = canvas.id): Promise<void> {
  const { signal, phase } = hooks
  signal.throwIfAborted()
  if (running.has(lock)) throw new Error(t('이 캔버스에서 이미 실행 중입니다.', 'This canvas is already running.'))
  const graph = structuredClone({ nodes: canvas.nodes, edges: canvas.edges })
  const { project, name: canvasName } = canvas
  const context = index(graph)
  const waiting = new Set<string>()
  let current: Block | undefined
  running.add(lock)
  try {
    estimate(graph, options)
    const steps = order(options, context)
    for (const node of steps) {
      waiting.add(node.id)
      phase(node.id, 'waiting')
    }
    for (const node of steps) {
      signal.throwIfAborted()
      current = node
      const { id, data } = node
      phase(id, 'running')
      const { jobs, change, completed = [], stream } = prepare(context, node, options.force)
      const outputs = [...completed]
      const imageJob = data.kind === 'generate' || data.kind === 'upscale'
      const prior = (data.history ?? data.batch ?? []).slice(completed.flat().length)
      function patch(change: Partial<Data>) {
        signal.throwIfAborted()
        Object.assign(data, change)
        hooks.patch(id, change)
      }
      for (const job of jobs) {
        const reply = await interruptible(signal, () => {
          const request: RunJob = { ...job, id: crypto.randomUUID(), node: id, canvas: canvas.id }
          if (capturesInputGraph(data)) {
            request.snapshot = { project, canvasName, graph: runPath(context, id) }
            if (stream) request.snapshot.lane = { node: stream.source.id, asset: stream.ids[outputs.length] }
          }
          return hooks.job(request)
        })
        signal.throwIfAborted()
        if (imageJob) {
          if (!reply.assets.length) throw new Error(t('이미지를 받지 못했습니다.', 'No image was returned.'))
          outputs.push(reply.assets.map(asset => asset.id))
        } else {
          if (!reply.text?.trim()) throw new Error(t('텍스트를 받지 못했습니다.', 'No text was returned.'))
          outputs.push([reply.text])
        }
        if (job !== jobs.at(-1) && change.signature) {
          patch({
            partial: { signature: change.signature, outputs: [...outputs] },
            ...(imageJob && { history: [...outputs.flat(), ...prior] })
          })
        }
      }
      if (jobs.length && imageJob) {
        change.batch = outputs.flat()
        change.history = [...change.batch, ...prior]
        change.selected = data.mode === 'select' ? undefined : change.batch[0]
      } else if (jobs.length) {
        change.resultText = outputs.flat().join('\n')
      }
      patch(change)
      if (jobs.length || needsChoice(data)) {
        markDescendants(context, id, child => {
          signal.throwIfAborted()
          hooks.patch(child, { stale: true })
        })
      }
      if (needsChoice(data)) {
        phase(id, 'choosing')
        const candidates = data.batch ?? []
        const selected = await interruptible(signal, () => hooks.choose(id, [...candidates]))
        signal.throwIfAborted()
        if (!candidates.includes(selected)) throw new Error(t('목록에 있는 이미지를 선택해 주세요.', 'Select an image from the list.'))
        phase(id, 'running')
        patch({ selected })
      }
      signal.throwIfAborted()
      waiting.delete(id)
      phase(id, 'success')
      current = undefined
    }
  } catch (error) {
    const failed = error instanceof InputError ? error.node : current
    if (!signal.aborted && failed) {
      waiting.delete(failed.id)
      phase(failed.id, 'failed')
    }
    for (const id of waiting) phase(id, 'stopped')
    signal.throwIfAborted()
    if (error instanceof InputError || !failed) throw error
    throw new InputError(failed, error instanceof Error ? error.message : t('실행에 실패했습니다.', 'Run failed.'))
  } finally {
    running.delete(lock)
  }
}
