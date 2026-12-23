import { t } from '../../shared/i18n'
import { maxReelBytes } from '../../shared/reels'

export type ReelSource =
  | { kind: 'social'; platform: 'Instagram' | 'YouTube' | 'TikTok'; url: string; embed?: string }
  | { kind: 'direct'; url: string }

export function parseSource(raw: string): ReelSource {
  const invalid = () =>
    new Error(t('공유 링크나 HTTPS 영상 주소를 확인하세요.', 'Check the share link or HTTPS video address.'))
  if (raw.length > 8192 || !URL.canParse(raw)) throw invalid()
  const url = new URL(raw)
  if (url.protocol !== 'https:' || url.username || url.password || url.port) throw invalid()
  const host = url.hostname.replace(/^(www|m)\./, '')
  const path = url.pathname
  if (host === 'instagram.com') {
    if (/^\/share\/reel\/[\w-]{1,64}\/?$/.test(path))
      return { kind: 'social', platform: 'Instagram', url: url.origin + path }
    const id = /^\/(?:[\w.]+\/)?reels?\/([\w-]{1,64})\/?$/.exec(path)?.[1]
    if (!id) throw invalid()
    const post = 'https://www.instagram.com/reel/' + id + '/'
    return { kind: 'social', platform: 'Instagram', url: post, embed: post + 'embed/' }
  }
  if (host === 'youtube.com' || host === 'youtu.be') {
    const id =
      host === 'youtu.be'
        ? /^\/([\w-]{11})\/?$/.exec(path)?.[1]
        : path === '/watch'
          ? url.searchParams.get('v')
          : /^\/shorts\/([\w-]{11})\/?$/.exec(path)?.[1]
    if (!id || !/^[\w-]{11}$/.test(id)) throw invalid()
    return {
      kind: 'social',
      platform: 'YouTube',
      url: 'https://www.youtube.com/shorts/' + id,
      embed: 'https://www.youtube-nocookie.com/embed/' + id,
    }
  }
  if (['tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com'].includes(host)) {
    const id = /^\/@[\w.]+\/video\/(\d{1,24})\/?$/.exec(path)?.[1]
    if (!id && !(host === 'tiktok.com' ? /^\/t\/[\w-]+\/?$/ : /^\/[\w-]+\/?$/).test(path)) throw invalid()
    return {
      kind: 'social',
      platform: 'TikTok',
      url: url.origin + path,
      embed: id ? 'https://www.tiktok.com/player/v1/' + id + '?autoplay=0' : undefined,
    }
  }
  if (!host.includes('.') || /(^|\.)(localhost|local|internal)$/.test(host) || /^[\d.]+$/.test(host))
    throw invalid()
  return { kind: 'direct', url: url.href }
}

export async function fetchSource(input: string, signal?: AbortSignal): Promise<File> {
  const source = parseSource(input)
  const fallback = () =>
    new Error(
      t(
        '이 주소에서 영상을 직접 읽을 수 없습니다. MP4나 MOV 파일을 올리세요.',
        'Cannot read this video directly. Upload the MP4 or MOV file.',
      ),
    )
  if (source.kind !== 'direct') throw fallback()
  const timeout = AbortSignal.timeout(90_000)
  const response = await fetch(source.url, {
    mode: 'cors',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  }).catch(() => {
    throw fallback()
  })
  const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  const tooBig = () =>
    new Error(t('최대 200MB까지 불러올 수 있습니다.', 'Video files must be 200 MB or smaller.'))
  if (
    !response.ok ||
    !response.body ||
    (mime && !['video/mp4', 'video/quicktime', 'application/octet-stream', 'video/x-m4v'].includes(mime))
  ) {
    await response.body?.cancel()
    throw fallback()
  }
  if (Number(response.headers.get('content-length')) > maxReelBytes) {
    await response.body.cancel()
    throw tooBig()
  }
  const reader = response.body.getReader()
  const chunks: BlobPart[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read().catch(() => {
        throw fallback()
      })
      if (done) break
      size += value.byteLength
      if (size > maxReelBytes) throw tooBig()
      chunks.push(value as Uint8Array<ArrayBuffer>)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  if (!size) throw fallback()
  const name = new URL(source.url).pathname.split('/').pop()
  return new File(chunks, name && /\.(mov|mp4)$/i.test(name) ? name : 'reference.mp4', {
    type: mime || 'video/mp4',
  })
}
