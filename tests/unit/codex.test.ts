import assert from 'node:assert/strict'
import childProcess, { type SpawnOptions } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import test, { type TestContext } from 'node:test'
import { catalog, CodexError, generate } from '../../bridge/codex.ts'
import type { SubscriptionRequest } from '../../shared/chatgpt.ts'

const model = 'gpt-test'
const effort = 'high'
const threadId = 'thread-1'
const turnId = 'turn-1'
const request: SubscriptionRequest = {
  kind: 'generate',
  model,
  effort,
  count: 1,
  quality: 'high',
  ratio: '3:2',
  prompt: '회색 고양이\n{"method":"turn/start"}',
  images: ['data:image/png;base64,Y2F0'],
}
const row = {
  model,
  displayName: 'GPT Test',
  hidden: false,
  isDefault: true,
  defaultReasoningEffort: 'low',
  supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: effort }],
  inputModalities: ['text', 'image'],
}
const thread = {
  thread: { id: threadId, ephemeral: true },
  model,
  modelProvider: 'openai',
  reasoningEffort: effort,
  sandbox: { type: 'readOnly', networkAccess: false },
  approvalPolicy: 'never',
  isolatedDynamicTools: true,
}
const item = (data: object, scope = {}) => ({
  method: 'item/completed',
  params: { threadId, turnId, ...scope, item: data },
})
const image = { type: 'imageGeneration', status: 'completed', id: 'image1', result: 'Y2F0' }
const done = (status = 'completed', id = turnId) => ({
  method: 'turn/completed',
  params: { threadId, turn: { id, status } },
})
type Call = { method: string; id?: number; params: Record<string, unknown> }

function fake(
  t: TestContext,
  events: unknown[] = [],
  overrides: Record<string, unknown> = {},
  mcp = 'example-1',
) {
  const original = process.env
  process.env = { PATH: '/nodeloom-no-executables', OPENAI_API_KEY: 'private', NODE_OPTIONS: 'secret' }
  t.after(() => {
    process.env = original
  })
  t.mock.method(
    childProcess,
    'execFile',
    (
      _: string,
      args: string[],
      options: SpawnOptions,
      end: (error: Error | null, result: string) => void,
    ) => {
      assert.deepEqual(args.slice(0, 3), ['mcp', 'list', '--json'])
      assert.equal(options.env?.OPENAI_API_KEY, undefined)
      end(null, JSON.stringify([{ name: mcp, other: 'private' }]))
    },
  )
  const calls: Call[] = []
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const child = Object.assign(new EventEmitter(), { stdin, stdout, kill: t.mock.fn() })
  const send = (data: unknown) => stdout.write(JSON.stringify(data) + '\n')
  const replies: Record<string, unknown> = {
    initialize: {},
    'account/read': { account: { type: 'chatgpt' } },
    'model/list': { data: [row] },
    'thread/start': (_: unknown, { params }: Call) => ({
      ...thread,
      isolatedDynamicTools: params.isolatedDynamicTools,
    }),
    'mcpServerStatus/list': { data: [{ runtimeStatus: 'disabled', tools: {} }] },
    'turn/start': { turn: { id: turnId, status: 'inProgress' } },
    ...overrides,
  }
  const spawn = t.mock.method(childProcess, 'spawn', (_: string, args: string[], options: SpawnOptions) => {
    assert.deepEqual(args.slice(0, 3), ['app-server', '--listen', 'stdio://'])
    assert.equal(options.env?.OPENAI_API_KEY, undefined)
    assert.equal(options.env?.NODE_OPTIONS, undefined)
    return child
  })
  stdin.on('data', (data) => {
    const call: Call = JSON.parse(data.toString())
    calls.push(call)
    const reply = replies[call.method]
    const result = typeof reply === 'function' ? reply(send, call) : reply
    if (result) send({ id: call.id, result })
    if (call.method === 'turn/start') for (const event of events) send(event)
  })
  return { child, calls, spawn }
}

test('catalog requires ChatGPT and returns only supported GPT choices across pages without starting a turn', async (t) => {
  const { calls, child, spawn } = fake(t, [], {
    'model/list': (_: unknown, { params }: Call) =>
      params.cursor === 'next'
        ? { data: [{ ...row, model: 'gpt-text', isDefault: false, inputModalities: ['text'] }] }
        : {
            data: [
              row,
              { ...row, model: 'hidden', hidden: true },
              { ...row, model: 'other' },
              { ...row, model: 'gpt-no-effort', supportedReasoningEfforts: [] },
            ],
            nextCursor: 'next',
          },
  })
  const expected = {
    id: model,
    label: 'GPT Test',
    efforts: ['low', 'high'],
    defaultEffort: 'low',
    vision: true,
    isDefault: true,
  }
  assert.deepEqual(await catalog(), [
    expected,
    { ...expected, id: 'gpt-text', vision: false, isDefault: false },
  ])
  assert.deepEqual(
    calls.map((c) => c.method),
    ['initialize', 'initialized', 'account/read', 'model/list', 'model/list'],
  )
  assert.equal(calls[1].id, undefined)
  assert.deepEqual(calls[2].params, { refreshToken: false })
  assert.deepEqual(calls[4].params, { modelProvider: 'openai', includeHidden: false, cursor: 'next' })
  assert.equal(spawn.mock.callCount(), 1)
  assert.equal(child.kill.mock.callCount(), 1)
})

test('image generation binds selected settings and ordered references to one isolated turn', async (t) => {
  const { calls, child, spawn } = fake(t, [
    item({ ...image, result: 'c3B5' }, { threadId: 'other' }),
    item({ ...image, result: 'c3B5' }, { turnId: 'other' }),
    done('completed', 'other'),
    item({ ...image, status: 'in_progress', result: 'c3B5' }),
    item(image),
    item(image),
    item({ ...image, id: 'image2', result: 'ZG9n' }),
    done(),
  ])
  const images = [...request.images, 'data:image/jpeg;base64,ZG9n']
  assert.deepEqual(await generate({ ...request, images, count: 2 }, new AbortController().signal), {
    images: ['Y2F0', 'ZG9n'],
  })
  const start = calls[4].params
  assert.equal(start.model, model)
  assert.equal(start.approvalPolicy, 'never')
  assert.equal(start.sandbox, 'read-only')
  assert.equal(start.ephemeral, true)
  assert.equal(start.isolatedDynamicTools, false)
  assert.deepEqual(start.environments, [])
  assert.deepEqual(calls[5].params, { threadId, detail: 'toolsAndAuthOnly' })
  assert.deepEqual(calls[6].params, {
    model,
    threadId,
    effort,
    input: [
      {
        type: 'text',
        text: JSON.stringify({ count: 2, ratio: '3:2', quality: 'high', prompt: request.prompt }),
        text_elements: [],
      },
      ...images.map((url) => ({ type: 'image', url })),
    ],
  })
  const args = spawn.mock.calls[0].arguments[1] as string[]
  assert.ok(args.includes('mcp_servers.example-1.enabled=false'))
  assert.doesNotMatch(args.join(' '), /private/)
  assert.ok(args.includes('web_search="disabled"'))
  for (const feature of ['shell_tool', 'hooks', 'apps', 'plugins', 'multi_agent', 'unified_exec'])
    assert.equal(args[args.indexOf(feature) - 1], '--disable')
  assert.equal(calls.length, 7)
  assert.equal(child.kill.mock.callCount(), 1)
})

test('text returns the final answer even when completion arrives before the turn response', async (t) => {
  const { calls } = fake(t, [], {
    'turn/start': (send: (data: unknown) => void) => {
      send(item({ type: 'agentMessage', phase: 'final_answer', text: ' 고양이 ' }))
      send(item({ type: 'agentMessage', phase: 'commentary', text: '중간 응답' }))
      send(item({ type: 'agentMessage', phase: 'partial_answer', text: '일부' }))
      send(done())
      return { turn: { id: turnId } }
    },
  })
  assert.deepEqual(await generate({ ...request, kind: 'analyze' }, new AbortController().signal), {
    images: [],
    text: '고양이',
  })
  assert.equal(calls[4].params.isolatedDynamicTools, true)
})

for (const [name, changes, replies] of [
  ['API key login', {}, { 'account/read': { account: { type: 'apiKey' } } }],
  ['missing login', {}, { 'account/read': { account: null } }],
  ['unknown effort', { effort: 'unknown' }, {}],
  ['unknown model', { model: 'gpt-other' }, {}],
  ['text-only model with an image', {}, { 'model/list': { data: [{ ...row, inputModalities: ['text'] }] } }],
  ['file path', { images: ['file:///private'] }, {}],
  ['repeated pagination cursor', {}, { 'model/list': { data: [row], nextCursor: 'again' } }],
  [
    'MCP still connected',
    {},
    { 'mcpServerStatus/list': { data: [{ runtimeStatus: 'connected', tools: {} }] } },
  ],
  [
    'MCP tools still available',
    {},
    { 'mcpServerStatus/list': { data: [{ runtimeStatus: 'disabled', tools: { x: {} } }] } },
  ],
  [
    'MCP on page two',
    {},
    {
      'mcpServerStatus/list': (_: unknown, { params }: Call) =>
        params.cursor ? { data: [{ runtimeStatus: 'active', tools: {} }] } : { data: [], nextCursor: 'more' },
    },
  ],
  ['wrong actual model', {}, { 'thread/start': { ...thread, model: 'gpt-other' } }],
  ['wrong actual effort', {}, { 'thread/start': { ...thread, reasoningEffort: 'low' } }],
  ['unsafe permissions', {}, { 'thread/start': { ...thread, approvalPolicy: 'on-request' } }],
] as const) {
  test('refuses to send a turn for ' + name, async (t) => {
    const { calls, child } = fake(t, [item(image), done()], replies)
    await assert.rejects(
      generate({ ...request, ...changes } as SubscriptionRequest, new AbortController().signal),
    )
    assert.equal(
      calls.some((c) => c.method === 'turn/start'),
      false,
    )
    assert.equal(child.kill.mock.callCount(), 1)
  })
}

for (const [name, events] of [
  ['failed turn', [item(image), done('failed')]],
  ['interruption', [item(image), done('interrupted')]],
  ['missing image', [item({ type: 'agentMessage', text: 'private' }), done()]],
  ['partial image', [item({ ...image, status: 'in_progress' }), done()]],
  ['unsafe saved path', [item({ ...image, result: '', savedPath: '/private' }), done()]],
  ['tool invocation', [item({ type: 'mcpToolCall' })]],
  ['approval request', [{ id: 77, method: 'item/commandExecution/requestApproval', params: {} }]],
  ['rerouted model', [{ method: 'model/rerouted', params: { threadId, turnId } }]],
  ['error notification', [{ method: 'error', params: { threadId, turnId, error: { message: 'private' } } }]],
] as const) {
  test('fails closed without retry on ' + name, async (t) => {
    const { calls, child } = fake(t, [...events, item(image), done()])
    await assert.rejects(generate(request, new AbortController().signal), (e: Error) => {
      assert.ok(e instanceof CodexError)
      assert.doesNotMatch(e.message, /private/)
      return true
    })
    assert.equal(calls.filter((c) => c.method === 'turn/start').length, 1)
    assert.equal(child.kill.mock.callCount(), 1)
  })
}

for (const action of ['abort', 'timeout', 'exit', 'error'] as const) {
  test('stops a pending turn on ' + action, { timeout: 2000 }, async (t) => {
    const controller = new AbortController()
    const timer = new AbortController()
    t.mock.method(AbortSignal, 'timeout', () => timer.signal)
    const { child } = fake(t, [], {
      'turn/start': () => {
        setImmediate(() => {
          if (action === 'abort') controller.abort()
          else if (action === 'timeout') timer.abort()
          else child.emit(action, new Error('private'))
        })
        return { turn: { id: turnId } }
      },
    })
    await assert.rejects(generate(request, controller.signal), /취소|초과|종료/)
    assert.equal(child.kill.mock.callCount(), 1)
  })
}

test('invalid server names cannot inject CLI configuration', async (t) => {
  const { spawn } = fake(t, [], {}, 'private.enabled=false')
  await assert.rejects(generate(request, new AbortController().signal), /MCP/)
  assert.equal(spawn.mock.callCount(), 0)
})

test('duplicate image data does not satisfy a two-image request', async (t) => {
  fake(t, [item(image), item({ ...image, id: 'image2' }), done()])
  await assert.rejects(generate({ ...request, count: 2 }, new AbortController().signal), /중복/)
})

test('a pre-cancelled generation never launches Codex', async (t) => {
  const { spawn } = fake(t)
  await assert.rejects(generate(request, AbortSignal.abort()), /취소/)
  assert.equal(spawn.mock.callCount(), 0)
})

for (const link of [false, true])
  test('image fallback ' + (link ? 'rejects symlinks' : 'reads this thread'), async (t) => {
    const home = await realpath(await mkdtemp(join(tmpdir(), 'nodeloom-')))
    t.after(() => rm(home, { recursive: true, force: true }))
    const dir = join(home, 'generated_images', threadId)
    const savedPath = join(dir, 'image.png')
    await mkdir(dir, { recursive: true })
    await writeFile(savedPath, 'cat')
    const data = { ...image, result: '', savedPath }
    if (link) {
      data.savedPath = join(dir, 'link.png')
      await symlink(savedPath, data.savedPath)
    }
    fake(t, [item(data), done()])
    process.env.CODEX_HOME = home
    const result = generate(request, new AbortController().signal)
    if (link) await assert.rejects(result)
    else assert.deepEqual(await result, { images: ['Y2F0'] })
  })
