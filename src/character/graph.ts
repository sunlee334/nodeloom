import { photoKey } from '../../shared/graph/campaign'
import { mentionIds } from '../../shared/graph/mentions'
import { t } from '../../shared/i18n'
import type { Asset, Graph } from '../../shared/model'
import { block, wire } from '../canvas/graph'
import type { GuideItem } from './catalog'

export type CharacterRef = { assetId: string; detail: string }
export type Identity = { assetIds: string[]; prompt: string }
export type CharacterPlan =
  | { mode: 'create' | 'change'; source?: string; references: CharacterRef[]; prompt: string; count: number }
  | (Identity & { mode: 'guide'; items: GuideItem[] })
  | (Identity & { mode: 'scene'; scene: string })

export function matchesRequest(
  signature: string,
  kind: 'generate' | 'analyze',
  { text, images }: { text: string; images: string[] },
) {
  try {
    const jobs = JSON.parse(signature)
    return (
      Array.isArray(jobs) &&
      jobs.length === 1 &&
      jobs[0]?.kind === kind &&
      jobs[0].prompt === text &&
      JSON.stringify(jobs[0].images) === JSON.stringify(images)
    )
  } catch {
    return false
  }
}

export function photoIds(plan: CharacterPlan) {
  if ('assetIds' in plan) return plan.assetIds
  const ids = plan.references.map((ref) => ref.assetId)
  if (plan.mode === 'change' && plan.source) ids.unshift(plan.source)
  return ids
}

export function characterIssue(plan: CharacterPlan): string {
  if (plan.prompt.length > 2048)
    return t('지시는 2,048자 이내로 입력하세요.', 'Keep the prompt within 2,048 characters.')
  if ('assetIds' in plan) {
    if (!plan.assetIds.length || plan.assetIds.length > 15)
      return t('확정한 인물의 사진을 1~15장 선택하세요.', 'Choose 1 to 15 photos of the approved person.')
    if (plan.mode === 'guide' && !plan.items.length)
      return t('가이드 항목을 하나 이상 선택하세요.', 'Choose at least one guide.')
    if (plan.mode === 'scene' && (!plan.scene.trim() || plan.scene.length > 2048))
      return t('새 장면을 1~2,048자로 설명하세요.', 'Describe the scene in 1 to 2,048 characters.')
  } else {
    if (plan.mode === 'change' && !plan.source?.trim())
      return t('변경할 인물의 원본 사진을 선택하세요.', 'Choose a source photo of the person to replace.')
    const limit = plan.mode === 'change' ? 15 : 16
    if (!plan.references.length || plan.references.length > limit)
      return t(`참조 사진을 1~${limit}장 선택하세요.`, `Choose 1 to ${limit} reference photos.`)
    if (plan.mode === 'change' && !plan.prompt.trim())
      return t('인물 변경 지시를 입력하세요.', 'Describe how to change the person.')
    if (plan.references.some(({ detail }) => detail.length > 300))
      return t('사진별 특징은 300자 이내로 입력하세요.', 'Keep each photo description within 300 characters.')
    if (!Number.isInteger(plan.count) || plan.count < 1 || plan.count > 3)
      return t('후보 수는 1~3장으로 선택하세요.', 'Choose 1 to 3 candidates.')
  }
  const ids = photoIds(plan)
  if (ids.some((id) => !id.trim()) || new Set(ids.map(photoKey)).size !== ids.length)
    return t('서로 다른 사진을 선택하세요.', 'Choose different photos for each input.')
  return ''
}

function proportions() {
  return (
    t(
      '보이는 범위에서 연령감, 두상과 헤어라인, 눈매와 눈 간격, 홍채색, 코와 입술, 치열, 귀와 턱선, 피부색과 결, 자연스러운 좌우 차이를 일관되게 표현하세요. 좌우는 인물 본인 기준이며 반전하지 마세요.',
      'Keep apparent age, head shape, hairline, eye shape and spacing, iris color, nose, lips, teeth, ears, jawline, skin tone, texture and natural asymmetry consistent wherever visible. Use the subject’s own left and right without mirroring.',
    ) +
    '\n' +
    t(
      '얼굴과 목, 쇄골과 어깨에 빛과 그림자가 자연스럽게 이어지도록 하세요. 머리와 몸의 비율, 흉곽과 가슴, 허리와 골반의 윤곽, 팔다리의 길이와 굵기, 손발 모양에 맞게 자세와 옷 주름을 표현하세요. 글자는 넣지 마세요.',
      'Match light and skin texture across the face, neck, collarbones and shoulders. Adapt posture and fabric folds to the head-to-body ratio, rib cage, chest, waist and pelvis, limb length and thickness, and hand and foot shapes. Omit lettering.',
    )
  )
}

function framing(size?: Pick<Asset, 'width' | 'height'>) {
  if (!size || size.height > size.width) return '2:3'
  return size.height === size.width ? '1:1' : '3:2'
}

export function characterGraph(plan: CharacterPlan, sourceSize?: Pick<Asset, 'width' | 'height'>): Graph {
  const issue = characterIssue(plan)
  if (issue) throw new Error(issue)

  const samePerson = 'assetIds' in plan
  const source = plan.mode === 'change' ? plan.source : undefined
  const ids = photoIds(plan)
  const columns = Math.ceil(Math.sqrt(ids.length / 2))
  const photos = ids.map((assetId, i) => {
    const scene = assetId === source
    const title = samePerson ? t('기준 사진', 'Approved photo') : t('외형 참조', 'Appearance reference')
    return block('image', (i % columns) * 340, Math.floor(i / columns) * 430, {
      assetId,
      title: scene ? t('변경 원본', 'Source scene') : title + ' ' + (source ? i : i + 1),
      role: scene ? t('구도', 'Composition') : t('인물', 'Person'),
      ...(!samePerson && !scene && { preserve: { identity: false } }),
    })
  })

  const directions: string[] = []
  if (samePerson) {
    directions.push(
      t(
        '기준 사진 속 인물은 모두 같은 성인 한 명입니다. 이 사진과 지정한 고정 특징만 기준으로 동일한 인물과 체형을 유지하세요. 확인된 점과 흉터의 위치와 개수를 지키고 가려진 특징은 추측하지 마세요.',
        'Depict the same adult as in the approved photos. Use only these photos and specified traits to preserve identity and body proportions. Keep visible marks and scars in their original positions and numbers. Do not infer hidden traits.',
      ),
    )
  } else {
    if (source) {
      const original = `@[${photos[0].id}]`
      directions.push(
        t(
          `${original}의 인물을 아래 외형 참조와 변경 지시에 따른 다른 성인 한 명으로 교체하세요. 별도 지시가 없으면 원본의 구도, 자세, 의상, 배경과 조명을 유지하고 원래 인물의 얼굴과 체형은 섞지 마세요.`,
          `Replace the person in ${original} with a different adult using the appearance references and change instructions below. Unless directed otherwise, retain the original composition, pose, clothing, setting and light. Exclude the original face and build unless explicitly requested.`,
        ),
      )
    } else {
      directions.push(
        t(
          '참조 사진에서 고른 특징을 조합해 어느 원본 인물과도 다른 새로운 가상 성인 한 명을 사진 한 장에 담으세요. 사진마다 지정한 특징을 우선하고 참조 인물을 그대로 복제하지 마세요.',
          'Combine cues from the reference photos into one new fictional adult per image, distinct from every reference person. Prioritize the traits specified for each photo and avoid copying any individual.',
        ),
        t(
          '별도 지시가 없으면 눈높이에서 정면 상반신을 촬영하세요. 정수리와 양쪽 어깨를 담고 편안하게 입을 다문 얼굴과 헤어라인을 가리지 마세요. 무채색 배경과 부드러운 확산광을 사용하세요.',
          'Unless directed otherwise, take a front-facing upper-body portrait at eye level in soft diffused light against a neutral background. Include the crown and both shoulders, with a relaxed closed mouth, clear face and visible hairline.',
        ),
      )
    }
    plan.references.forEach(({ detail }, i) => {
      const index = source ? i + 1 : i
      const photo = photos[index]
      directions.push(
        `[${index + 1}] @[${photo.id}] ${detail.trim() || t('전체적인 인상 참고', 'Use the overall impression')}`,
      )
    })
  }
  directions.push(proportions())
  const text = samePerson ? plan.prompt : [...directions, plan.prompt.trim()].filter(Boolean).join('\n')
  const x = columns * 340
  const prompt = block('prompt', x, (Math.ceil(ids.length / columns) - 1) * 215, {
    title: samePerson
      ? t('인물 고정 특징', 'Identity and proportions')
      : source
        ? t('인물 변경 지시', 'Change instructions')
        : t('새 인물 설계', 'Character brief'),
    text,
    literalMentions: mentionIds({ text }).filter((id) => !photos.some((photo) => photo.id === id)),
  })
  const graph: Graph = { nodes: [...photos, prompt], edges: photos.map((photo) => wire(photo, prompt.id)) }
  const shots =
    plan.mode === 'guide'
      ? plan.items.map(({ id, title, text, ratio }) => ({ title: `${id} · ${title}`, text, ratio }))
      : plan.mode === 'scene'
        ? [
            {
              title: t('같은 인물의 새 장면', 'New scene with the same character'),
              text:
                t(
                  '참조 사진의 구도와 배경을 따라 하지 말고 아래 장면을 사진 한 장으로 표현하세요.',
                  'Create a single photo of the scene below, independent of the framing and background of the references.',
                ) +
                '\n' +
                plan.scene.trim(),
              ratio: '2:3',
            },
          ]
        : [
            {
              title: source
                ? t('변경한 인물', 'Changed character')
                : t('새 인물 후보', 'Character candidates'),
              text: '',
              ratio: framing(source ? sourceSize : undefined),
            },
          ]
  const across = shots.length === 2 ? 1 : Math.ceil(Math.sqrt(shots.length))
  const count = samePerson ? 1 : plan.count
  shots.forEach(({ title, text: shot, ratio }, i) => {
    const text = samePerson ? [...directions, shot].join('\n') : shot
    const left = x + 390 + (i % across) * 830
    const top = Math.floor(i / across) * 980
    const generator = block('generate', left, top, {
      title,
      text,
      ratio,
      character: plan.mode,
      count,
      mode: count > 1 ? 'all' : 'auto',
      literalMentions: mentionIds({ text }),
      guidance: { facePriority: samePerson, naturalPhoto: true },
    })
    const output = block('output', left + 440, top, { title: title + t(' 결과', ' result') })
    graph.nodes.push(generator, output)
    graph.edges.push(wire(prompt, generator.id), wire(generator, output.id))
  })
  return graph
}
