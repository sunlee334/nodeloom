import sharp from 'sharp'
import { Problem } from '../jobs.ts'

// Text is Pango markup here. FFmpeg only receives the generated image path.
export async function paintCaption(text: string, path: string) {
  const plain = text
    .trim()
    .replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ')
    .replace(/\n+/g, '\n')
  const escaped = plain.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  try {
    const glyphs = await sharp({
      text: {
        text: '<span foreground="white">' + escaped + '</span>',
        font: 'sans bold 56',
        width: 900,
        wrap: 'word-char',
        align: 'center',
        spacing: 6,
        rgba: true,
      },
    })
      .resize(900, 420, { fit: 'inside', withoutEnlargement: true })
      .png()
      .toBuffer({ resolveWithObject: true })
    await sharp({
      create: {
        width: glyphs.info.width + 60,
        height: glyphs.info.height + 40,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0.66 },
      },
    })
      .composite([{ input: glyphs.data }])
      .png()
      .toFile(path)
  } catch {
    throw new Problem(400, '자막을 표시할 수 없습니다. 입력한 글자와 시스템 글꼴을 확인하세요.')
  }
}
