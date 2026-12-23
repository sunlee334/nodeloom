import { expect, type Page } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import { test, workspaceDraft } from './fixture'
import { sampleMusic, sampleVideo } from '../reels/fixtures'
import { inspect } from '../../server/reels/media'
import type { ReelCatalog } from '../../shared/reels'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
async function open(p: Page) {
  await button(p, '릴스 스튜디오').click()
  const dialog = p.getByRole('dialog', { name: '릴스 스튜디오' })
  await expect(dialog.locator('[aria-busy]')).toHaveAttribute('aria-busy', 'false')
  return dialog
}
async function importClip(p: Page) {
  await p
    .getByLabel('참고 영상 파일', { exact: true })
    .setInputFiles({ name: 'dance.mp4', mimeType: 'video/mp4', buffer: sampleVideo() })
  await expect(button(p, '캐릭터 선택')).toBeEnabled({ timeout: 12000 })
}
const library = async (p: Page): Promise<ReelCatalog> =>
  (await p.request.get(new URL('/api/reels', p.url()).href)).json()

test.use({
  reels: {
    available: () => ({ fal: ['motion', 'style', 'replace'], local: [] }),
    async submit() {
      return 'stub-receipt'
    },
    async poll(plan, id, output) {
      if (id !== 'stub-receipt' || plan.draft.mode !== 'replace') return 'failed'
      await writeFile(output, sampleVideo())
      return 'done'
    },
  },
})

test('소셜 주소는 미리보기만 하고 직접 주소는 파일로 가져온다', async ({ ui: p }) => {
  await p.route('https://www.instagram.com/**', (route) =>
    route.fulfill({ body: 'Preview', contentType: 'text/html' }),
  )
  const dialog = await open(p)
  const address = dialog.getByLabel('참고 영상 URL')
  await address.fill('https://www.instagram.com/reel/a1b2c3/?igsh=private')
  await button(p, '링크 불러오기').click()
  await expect(dialog.locator('iframe')).toHaveAttribute(
    'src',
    'https://www.instagram.com/reel/a1b2c3/embed/',
  )
  await expect(button(p, '캐릭터 선택')).toBeDisabled()
  expect((await library(p)).media).toEqual([])
  await p.route('https://cdn.example.org/video.mp4', (route) =>
    route.fulfill({
      body: sampleVideo(),
      contentType: 'video/mp4',
      headers: { 'access-control-allow-origin': '*' },
    }),
  )
  await address.fill('https://cdn.example.org/video.mp4')
  await button(p, '링크 불러오기').click()
  await expect(button(p, '캐릭터 선택')).toBeEnabled({ timeout: 12000 })
  await expect(dialog.locator('iframe')).toHaveCount(0)
  await expect(dialog.locator('video')).toHaveJSProperty('videoHeight', 320)
  expect((await library(p)).media[0].name).toBe('video.mp4')
  await p.setViewportSize({ width: 390, height: 844 })
  await expect(button(p, '이 영상 편집')).toBeInViewport()
  expect(await dialog.locator('.dialog').evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(
    1,
  )
})

test('기존 프로필과 구간을 확인하고 승인한 결과를 다시 열어 비교한다', async ({ ui: p }) => {
  const { workspace, save } = await workspaceDraft(p)
  const ids = workspace.canvases[0].nodes.filter((n) => n.data.kind === 'image').map((n) => n.data.assetId!)
  workspace.profiles = [{ id: 'saved', name: '서연', assetIds: ids, appearance: '검은 단발' }]
  await save()
  await p.reload()
  const dialog = await open(p)
  await importClip(p)
  await button(p, '캐릭터 선택').click()
  await dialog.getByLabel('캐릭터 프로필').selectOption('saved')
  await expect(dialog.getByLabel('캐릭터 외형')).toHaveValue('검은 단발')
  await button(p, '인물 교체').click()
  await dialog.getByLabel('장면 설명').fill('밝은 표정')
  await dialog.getByLabel('길이 (초)').fill('3')
  await dialog.getByLabel('시작 (초)').fill('')
  await expect(button(p, '생성 요청 검토')).toBeDisabled()
  await button(p, '여기서 시작').click()
  await expect(dialog.getByLabel('길이 (초)')).toHaveValue('3')
  await dialog.getByLabel('시작 (초)').fill('0.5')
  await button(p, '생성 요청 검토').click()
  await expect(dialog).toContainText('밝은 표정')
  await expect(dialog).toContainText('$0.378')
  await expect(dialog).toContainText('24시간')
  expect((await library(p)).runs).toHaveLength(0)
  const confirm = dialog.getByLabel('전송 자료와 예상 비용을 확인했습니다.')
  await expect(button(p, '승인하고 생성')).toBeDisabled()
  await confirm.check()
  await button(p, '수정').click()
  await dialog.getByLabel('장면 설명').fill('변경된 장면')
  await button(p, '생성 요청 검토').click()
  await expect(confirm).not.toBeChecked()
  await expect(button(p, '승인하고 생성')).toBeDisabled()
  await confirm.check()
  await button(p, '승인하고 생성').click()
  await expect(button(p, '상태 확인')).toBeEnabled({ timeout: 12000 })
  await expect(dialog).toContainText('상태 확인은 무료입니다.')
  await p.reload()
  await open(p)
  await button(p, '생성 기록').click()
  await button(p, '상태 확인').click()
  await button(p, '참고 영상과 비교').click()
  await expect(dialog.locator('video')).toHaveCount(2)
  const { runs } = await library(p)
  expect(runs).toHaveLength(1)
  expect(runs[0]).toMatchObject({
    state: 'done',
    draft: { mode: 'replace', startMs: 500, endMs: 3500, faceId: ids[0], bodyId: ids[1] },
  })
  expect((await workspaceDraft(p)).workspace.profiles).toEqual(workspace.profiles)
})

test('마지막 클립을 삭제하면 탭을 바꿔도 빈 타임라인이 유지된다', async ({ ui: p }) => {
  await open(p)
  await importClip(p)
  await button(p, '이 영상 편집').click()
  await button(p, '클립 삭제 1').click()
  await button(p, '참고 영상').click()
  await button(p, '편집 · 저장').click()
  await expect(button(p, '클립 삭제 1')).toHaveCount(0)
  await expect(button(p, 'MP4 만들기')).toBeDisabled()
  await button(p, '클립 추가').click()
  await expect(button(p, '클립 삭제 1')).toBeEnabled()
})

test('로컬 편집한 음악과 자막이 들어간 9:16 MP4를 미리 보고 같은 파일을 저장한다', async ({ ui: p }) => {
  const dialog = await open(p)
  await importClip(p)
  await button(p, '이 영상 편집').click()
  await dialog.getByLabel('클립 종료 (초)').fill('1.5')
  await dialog.getByLabel('클립 원본 소리 유지').uncheck()
  await dialog
    .getByLabel('음악 파일', { exact: true })
    .setInputFiles({ name: 'theme.mp3', mimeType: 'audio/mpeg', buffer: sampleMusic() })
  await expect(dialog.locator('audio')).toBeVisible()
  await button(p, '자막 추가').click()
  await dialog.getByLabel('자막 1', { exact: true }).fill('반가워요!')
  await button(p, 'MP4 만들기').click()
  const download = dialog.getByRole('link', { name: 'MP4 다운로드' })
  await expect(download).toBeVisible({ timeout: 15000 })
  const [file] = await Promise.all([p.waitForEvent('download'), download.click()])
  const path = await file.path()
  const video = dialog.locator('video')
  await expect(video).toHaveJSProperty('videoWidth', 1080)
  const response = await p.request.get(new URL((await video.getAttribute('src'))!, p.url()).href)
  expect((await readFile(path)).equals(await response.body())).toBe(true)
  expect(await inspect(path, 'video')).toMatchObject({
    width: 1080,
    height: 1920,
    durationMs: 1500,
    hasAudio: true,
  })
  expect((await library(p)).runs).toHaveLength(0)
})
