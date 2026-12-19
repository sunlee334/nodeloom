import { expect, type Page } from '@playwright/test'
import sharp from 'sharp'
import { setTimeout as wait } from 'node:timers/promises'
import { test } from './fixture'
import { Problem } from '../../server/jobs'

const model = {
  id: 'test',
  label: 'Offline test',
  efforts: ['low'],
  defaultEffort: 'low',
  isDefault: true,
  vision: true,
}
let calls = 0
let limited = false
test.beforeEach(() => {
  calls = 0
  limited = false
})
test.use({
  subscription: {
    catalog: async () => ({ models: [model] }),
    generate: async (request) => {
      calls++
      if (limited) throw new Problem(429, 'limit')
      await wait(400)
      const images = await Promise.all(
        Array.from({ length: request.count }, async (_, i) => {
          const bytes = await sharp({
            create: { width: 18, height: 16, channels: 3, background: i ? 'red' : 'green' },
          })
            .png()
            .toBuffer()
          return bytes.toString('base64')
        }),
      )
      return { images }
    },
  },
})

async function approve(p: Page) {
  await p.getByRole('button', { name: '이미지 생성', exact: true }).click()
  await expect(p.getByRole('dialog')).toContainText('ChatGPT 구독')
  const ack = p.waitForResponse((r) => r.url().endsWith('/api/runs') && r.request().method() === 'POST')
  await p.getByRole('dialog').getByRole('button', { name: '실행', exact: true }).click()
  expect((await ack).status()).toBe(202)
}

test('브라우저를 닫고 새 탭으로 돌아오면 승인한 작업과 갤러리를 이어서 본다', async ({ ui: p }) => {
  const next = await p.context().newPage()
  const url = p.url()
  await approve(p)
  await p.close()
  await next.goto(url)
  await expect(next.locator('.nl-gallery button')).toHaveCount(4)
  await next.getByRole('button', { name: '실행 대기열' }).click()
  await expect(next.locator('.run-record')).toContainText('완료')
  expect(calls).toBe(1)
  await next.close()
})

test('구독 한도 정지와 재시도는 승인 번호를 한 번만 사용한다', async ({ ui: p }) => {
  limited = true
  await approve(p)
  await p.getByRole('button', { name: '실행 대기열' }).click()
  await expect(p.getByRole('alert')).toContainText('일시 정지')
  await expect(p.locator('.run-record')).toContainText('전송 확인 필요')
  expect(calls).toBe(1)
  limited = false
  p.once('dialog', (d) => d.accept())
  await p.getByRole('button', { name: '확인 후 재시도' }).click()
  await expect(p.locator('.run-record')).toContainText('완료')
  expect(calls).toBe(2)
  await p.keyboard.press('Escape')
  await p.getByLabel('인터페이스 언어').selectOption('en')
  await p.getByRole('button', { name: 'Run queue' }).click()
  await expect(p.locator('.run-record')).toContainText('Completed')
})

test('계정 조회가 끝나기 전에도 기록과 로컬 편집을 사용할 수 있다', async ({ ui: p }) => {
  let release!: () => void
  const delayed = new Promise<void>((done) => {
    release = done
  })
  const requests: string[] = []
  p.on('request', (r) => requests.push(new URL(r.url()).pathname))
  await p.route('**/api/status', async (route) => {
    await delayed
    await route.continue()
  })
  try {
    await p.reload({ waitUntil: 'domcontentloaded' })
    await expect(p.locator('.nl-generate')).toBeVisible()
    await p.locator('.library-btn').click()
    await expect(p.locator('.assets .photo')).toHaveCount(4)
    expect(requests).not.toContain('/api/assets')
    expect(calls).toBe(0)
  } finally {
    release()
  }
})
