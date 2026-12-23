import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { promisify } from 'node:util'
import { path as ffmpeg } from '@seankit/ffmpeg'
import { path as ffprobe } from '@seankit/ffprobe'
import { maxReelBytes, maxReelMs, type ReelDraft, type ReelEdit, type ReelInfo } from '../../shared/reels.ts'
import { Problem } from '../jobs.ts'
import { paintCaption } from './captions.ts'
import { frameAt, framesForClip } from './frames.ts'

type Kind = 'video' | 'music'
type Stream = {
  codec_type: string
  width?: number
  height?: number
  duration?: string
  disposition?: { attached_pic: number }
}
type MediaFile = { path: string; info: ReelInfo }

const run = promisify(execFile)
const seconds = (ms: number) => String(ms / 1000)
const maxPixels = 4096 * 2304
const inputLimits = (kind: Kind) => [
  '-protocol_whitelist',
  'file',
  '-format_whitelist',
  kind === 'video' ? 'mov' : 'mov,mp3,wav,aac,ogg,flac',
  '-max_pixels',
  String(maxPixels),
  '-max_streams',
  '16',
]

async function execute(binary: string | null, args: string[], timeout: number) {
  const unavailable = new Problem(503, 'FFmpeg와 FFprobe 설치를 확인하세요.')
  if (!binary) throw unavailable
  try {
    return (
      await run(binary, ['-v', 'error', ...args], { timeout, killSignal: 'SIGKILL', maxBuffer: 128 * 1024 })
    ).stdout
  } catch (error) {
    if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'EACCES'))
      throw unavailable
    if (error instanceof Error && 'killed' in error && error.killed)
      throw new Problem(408, '미디어 처리 시간이 초과되었습니다. 짧은 파일을 사용하세요.')
    throw new Problem(400, '파일을 처리할 수 없습니다. 미디어 형식과 재생 상태를 확인하세요.')
  }
}

export async function inspect(path: string, kind: Kind): Promise<ReelInfo> {
  const file = await stat(path)
  if (file.size > maxReelBytes) throw new Problem(413, '영상과 음악은 파일당 최대 200MB까지 지원합니다.')
  if (!file.isFile() || !file.size) throw new Problem(400, '비어 있지 않은 미디어 파일을 선택하세요.')
  const json = await execute(
    ffprobe,
    [
      ...inputLimits(kind),
      '-show_entries',
      'format=duration:stream=codec_type,width,height,duration:stream_disposition=attached_pic',
      '-of',
      'json',
      '-i',
      path,
    ],
    15_000,
  )
  const { streams, format } = JSON.parse(json) as { streams: Stream[]; format: { duration?: string } }
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)
  const audio = streams.find((s) => s.codec_type === 'audio')
  if (kind === 'video' && !video) throw new Problem(400, 'MP4 또는 MOV 영상을 선택하세요.')
  if (kind === 'music' && (video || !audio)) throw new Problem(400, '음악 파일을 선택하세요.')
  const durationMs = Math.round(Number((video ?? audio)?.duration ?? format.duration) * 1000)
  if (
    !Number.isSafeInteger(durationMs) ||
    durationMs < 500 ||
    durationMs > maxReelMs ||
    Math.round(Number(format.duration) * 1000) > maxReelMs
  )
    throw new Problem(400, '0.5초에서 180초 사이의 파일을 선택하세요.')
  const width = video?.width ?? 0
  const height = video?.height ?? 0
  if (
    video &&
    (Math.min(width, height) < 16 ||
      Math.max(width, height) > 4096 ||
      width * height > maxPixels ||
      Math.max(width, height) > 5 * Math.min(width, height))
  )
    throw new Problem(400, '영상 해상도나 가로세로 비율을 확인하세요.')
  return { durationMs, width, height, hasAudio: !!audio }
}

const encoding = [
  '-c:v',
  'libx264',
  '-pix_fmt',
  'yuv420p',
  '-preset',
  'veryfast',
  '-crf',
  '19',
  '-maxrate',
  '7500k',
  '-bufsize',
  '15000k',
  '-threads',
  '4',
]
const source = (path: string, kind: Kind = 'video') => [...inputLimits(kind), '-threads', '2', '-i', path]

async function transcode(args: string[], output: string, kind: Kind, durationMs: number) {
  await execute(
    ffmpeg,
    [
      '-nostdin',
      '-xerror',
      '-n',
      '-filter_complex_threads',
      '3',
      ...args,
      '-map_metadata',
      '-1',
      '-map_metadata:s',
      '-1',
      '-map_chapters',
      '-1',
      '-t',
      seconds(durationMs),
      ...(kind === 'video' ? encoding : []),
      '-c:a',
      'aac',
      '-b:a',
      '160k',
      '-ac',
      '2',
      '-ar',
      '48000',
      '-movflags',
      '+faststart',
      '-fs',
      String(maxReelBytes),
      output,
    ],
    240_000,
  )
  const info = await inspect(output, kind)
  if (Math.abs(info.durationMs - durationMs) > 100)
    throw new Problem(400, '미디어 길이가 일치하지 않습니다. 원본 파일을 확인하세요.')
  return info
}

const proportional = (box: string, fit: 'increase' | 'decrease') =>
  'scale=' + box + ':force_original_aspect_ratio=' + fit + ':force_divisible_by=2:reset_sar=1'

export async function normalize(input: string, output: string, kind: Kind) {
  const info = await inspect(input, kind)
  const args = source(input, kind)
  if (kind === 'video')
    args.push(
      '-map',
      '0:V:0',
      '-vf',
      'fps=30:start_time=0,' + proportional("'min(3840,iw)':'min(3840,ih)'", 'decrease'),
    )
  // A later cut can start after the last audio sample. Preserve a seekable silent tail.
  if (info.hasAudio)
    args.push(
      '-map',
      '0:a:0',
      '-af',
      'aresample=48000:async=1:first_pts=0' + (kind === 'video' ? ',apad' : ''),
    )
  return transcode(args, output, kind, info.durationMs)
}

export async function cutReference(input: string, output: string, draft: ReelDraft): Promise<void> {
  const info = await transcode(
    [
      '-ss',
      seconds(draft.startMs),
      ...source(input),
      '-map',
      '0:V:0',
      '-an',
      '-vf',
      'fps=30:start_time=0,' + proportional("'max(720,iw)':'max(720,ih)'", 'increase'),
    ],
    output,
    'video',
    draft.endMs - draft.startMs,
  )
  if (info.hasAudio || Math.min(info.width, info.height) < 720 || Math.max(info.width, info.height) > 3840)
    throw new Problem(400, '참고 영상은 각 변이 720~3840픽셀이어야 합니다.')
}

export async function render(
  edit: ReelEdit,
  files: Map<string, MediaFile>,
  output: string,
): Promise<ReelInfo> {
  const inputs: string[] = []
  const filters: string[] = []
  let elapsed = 0
  const withSound = edit.keepAudio && edit.shots.some((s) => files.get(s.mediaId)!.info.hasAudio)
  const frame =
    edit.fit === 'contain'
      ? proportional('1080:1920', 'decrease') + ',pad=1080:1920:(ow-iw)/2:(oh-ih)/2'
      : proportional('1080:1920', 'increase') + ',crop=1080:1920'

  const clips = edit.shots.map(({ mediaId, startMs, endMs }, i) => {
    const { path, info } = files.get(mediaId)!
    const frames = framesForClip(elapsed, endMs - startMs)
    elapsed += endMs - startMs
    inputs.push('-ss', seconds(startMs), '-t', seconds(endMs - startMs), ...source(path))
    filters.push(
      `[${i}:V:0]fps=30:start_time=0,tpad=stop_mode=clone:stop_duration=0.1,trim=end_frame=${frames},` +
        `${frame},format=yuv420p,setsar=1,setpts=PTS-STARTPTS[v${i}]`,
    )
    if (!withSound) return `[v${i}]`
    const sound = info.hasAudio
      ? `[${i}:a]aresample=48000:async=1:first_pts=0,aformat=channel_layouts=stereo,apad`
      : 'anullsrc=r=48000:cl=stereo'
    filters.push(`${sound},atrim=end_sample=${frames * 1600},asetpts=PTS-STARTPTS[a${i}]`)
    return `[v${i}][a${i}]`
  })
  const length = (frameAt(elapsed) * 1000) / 30
  filters.push(
    clips.join('') +
      `concat=n=${clips.length}:v=1:a=${withSound ? 1 : 0}[base]` +
      (withSound ? '[sound]' : ''),
  )
  let video = '[base]'
  let audio = withSound ? '[sound]' : ''
  let index = clips.length
  if (edit.musicId) {
    inputs.push('-stream_loop', '-1', ...source(files.get(edit.musicId)!.path, 'music'))
    filters.push(
      `[${index++}:a]aresample=48000,volume=${edit.musicVolume},atrim=duration=${seconds(length)}[music]`,
    )
    if (withSound)
      filters.push(
        '[sound][music]amix=inputs=2:duration=first:normalize=0,alimiter=level=false:latency=1[mix]',
      )
    audio = withSound ? '[mix]' : '[music]'
  }
  const position = { top: '170', center: '(H-h)/2', bottom: 'H-h-270' }
  for (const [i, caption] of edit.captions.entries()) {
    const path = output + `.caption-${i}.png`
    await paintCaption(caption.text, path)
    inputs.push('-protocol_whitelist', 'file', '-i', path)
    const active = `gte(t,${seconds(caption.startMs)})*lt(t,${seconds(caption.endMs)})`
    filters.push(
      `${video}[${index++}:v]overlay=(W-w)/2:${position[caption.position]}:enable='${active}'[text${i}]`,
    )
    video = `[text${i}]`
  }
  const info = await transcode(
    [
      ...inputs,
      '-filter_complex',
      filters.join(';'),
      '-map',
      video,
      '-r',
      '30',
      ...(audio ? ['-map', audio] : ['-an']),
    ],
    output,
    'video',
    length,
  )
  if (info.width !== 1080 || info.height !== 1920 || info.hasAudio !== !!audio)
    throw new Problem(500, '완성 영상의 크기와 오디오를 확인할 수 없습니다.')
  return info
}
