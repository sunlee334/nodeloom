import { language, t } from '../../shared/i18n'
import { mentionIds } from '../../shared/graph/mentions'
import { requestPreview } from '../../shared/graph/engine'
import type { Data, Graph, InfluencerProfile, ProductCategory } from '../../shared/model'
import { block, wire } from '../canvas/graph'

type Shot = { id: string; title: string; text: string; suggested?: boolean }

export function shotList(): Shot[] {
  return [
    {
      id: 'lifestyle',
      title: t('일상 사진', 'Lifestyle'),
      text: t(
        '창가 테이블에 제품을 놓고 옆에서 자연스럽게 미소 짓는 모습. 부드러운 아침 햇빛과 눈높이의 구도.',
        'Place the product on a table by a window. Capture a casual smile beside it at eye level in soft morning light.',
      ),
    },
    {
      id: 'studio',
      title: t('스튜디오 화보', 'Studio portrait'),
      text: t(
        '밝은 스튜디오에서 제품을 얼굴 옆에 든 상반신 사진. 손가락으로 제품 정면을 가리지 마세요.',
        'Shoot a half-length portrait in a bright studio with the product next to the face. Keep fingers clear of the front.',
      ),
    },
    {
      id: 'selfie',
      title: t('셀카', 'Selfie'),
      text: t(
        '스마트폰 전면 카메라를 향해 제품을 보여 주는 자연광 셀카. 화면을 좌우 반전하지 마세요.',
        'Take a candid daylight selfie presenting the product to the front camera. Keep the label facing the right way.',
      ),
    },
    {
      id: 'use',
      title: t('사용 장면', 'In use'),
      text: t(
        '제품을 실제로 사용하는 순간을 가까이에서 촬영하세요. 자연스러운 손 모양과 접촉 그림자를 보여 주세요.',
        'Capture a close-up of the product in use with a natural grip and contact shadows.',
      ),
    },
    {
      id: 'banner',
      title: t('가로 배너', 'Landscape banner'),
      text: t(
        '인물과 제품을 화면 오른쪽에 두세요. 왼쪽에는 나중에 문구를 넣을 여백을 남기세요.',
        'Place the person and product on the right. Leave the left side clear for copy to be added later.',
      ),
    },
  ]
}

export type CampaignPlan = {
  profile: Pick<InfluencerProfile, 'name' | 'appearance' | 'assetIds'>
  product: { title: string; assetId: string; details: string; category?: ProductCategory }
  brief: string
  audience: string
  style?: string
  shots: Shot[]
}

function literal(text: string) {
  const ids = mentionIds({ text })
  return ids.length ? { literalMentions: ids } : {}
}

export function campaignGraph(plan?: CampaignPlan): Graph {
  const profile = plan?.profile
  const people = (profile?.assetIds ?? [undefined]).map((assetId, i, refs) =>
    block('image', 0, i * 430, {
      role: '인물',
      assetId,
      title: (profile?.name.trim() || t('인물 원본', 'Portrait')) + (refs.length > 1 ? ' ' + (i + 1) : ''),
    }),
  )
  const item = plan?.product
  const product = block('image', 0, people.length * 430, {
    role: '제품',
    title: item?.title || t('제품 원본', 'Product photo'),
    assetId: item?.assetId,
    ...((item?.details || item?.category) && {
      product: {
        assetId: item.assetId,
        details: item.details,
        category: item.category && { key: item.category, language: language() },
      },
    }),
  })
  const portraits = people.map((photo) => `@[${photo.id}]`).join(', ')
  const productTag = `@[${product.id}]`
  const intro = t(
    `${portraits} 속 같은 인물 한 명이 ${productTag} 제품 한 개를 소개하는 광고 사진. 빛의 방향과 그림자를 일치시키고 별도 자막을 넣지 마세요.`,
    `Show one person using ${portraits} as views of the same individual. Present one ${productTag}. Match the lighting and shadows. Omit added captions.`,
  )
  const directions = [
    profile?.appearance.trim(),
    plan?.brief.trim(),
    plan?.style?.trim() && t('브랜드 스타일 · ', 'Brand style · ') + plan.style.trim(),
    plan?.audience.trim() && t('대상 고객은 ', 'Intended audience is ') + plan.audience.trim(),
  ]
    .filter(Boolean)
    .join('\n')
  const prompt = block('prompt', 340, 280, {
    title: t('공통 광고 지시', 'Campaign brief'),
    text: [intro, directions].filter(Boolean).join('\n'),
    ...literal(directions),
  })
  const shots = plan?.shots ?? shotList().slice(0, 2)
  const columns = shots.length > 2 ? 2 : 1
  const generators = shots.map(({ id, title, text, suggested }, i) =>
    block('generate', 720 + (i % columns) * 410, Math.floor(i / columns) * 820, {
      title,
      text,
      ...literal(text),
      campaign: true,
      ...(suggested && item && { shotProductId: item.assetId }),
      ratio: id === 'banner' ? '3:2' : '2:3',
    }),
  )
  const references = [...people, product]
  return {
    nodes: [...references, prompt, ...generators],
    edges: [
      ...references.map((source) => wire(source, prompt.id)),
      ...generators.map((shot) => wire(prompt, shot.id)),
    ],
  }
}

export function portraitGraph(appearance: string): Graph {
  const text = [
    t(
      '성인 가상 인플루언서 한 명의 사실적인 정면 상반신 사진. 기존 인물과 다른 독창적인 얼굴, 편안한 표정과 자연스러운 피부 결. 중립 배경과 부드러운 확산광을 사용하고 얼굴을 가리는 장식과 글자는 제외하세요.',
      'Create a photorealistic portrait of one fictional adult influencer with an original face. Frame the upper body head-on, with a relaxed expression, natural skin texture, a neutral background and diffused light. Keep the face unobstructed and omit text.',
    ),
    appearance.trim(),
  ]
    .filter(Boolean)
    .join('\n')
  return {
    nodes: [
      block('generate', 0, 0, {
        title: t('가상 인물 후보', 'Portrait candidates'),
        text,
        ...literal(text),
        count: 3,
        ratio: '2:3',
      }),
    ],
    edges: [],
  }
}

type Purpose = NonNullable<Data['adAnalysis']>

function analyzerGraph(assetId: string, title: string, purpose: Purpose, text: string): Graph {
  const image = block('image', 0, 0, { assetId, title, role: '제품', omitLabel: true })
  const analyzer = block('analyze', 340, 0, {
    title: purpose === 'product' ? t('제품 분석', 'Product analysis') : t('AI 촬영안', 'AI shot plan'),
    adAnalysis: purpose,
    ...(purpose === 'shots' && { shotProductId: assetId }),
    text,
    ...literal(text),
  })
  return { nodes: [image, analyzer], edges: [wire(image, analyzer.id)] }
}

function analysis(graph: Graph, assetId: string, purpose: Purpose, prompt?: string) {
  return graph.nodes.findLast(({ id, data }) => {
    if (data.kind !== 'analyze' || data.adAnalysis !== purpose || data.stale || !data.resultText) return false
    if (prompt && data.text !== prompt) return false
    const input = requestPreview(graph, id)
    return (
      input.count === 1 &&
      input.images.length === 1 &&
      input.images[0] === assetId &&
      (!prompt || input.text === prompt)
    )
  })
}

export function productAnalysisGraph(assetId: string, title: string): Graph {
  return analyzerGraph(
    assetId,
    title,
    'product',
    t(
      '사진 속 제품의 형태, 비율, 색상, 재질, 부품, 로고와 라벨 위치를 촬영용으로 간결하게 설명하세요. 제품에 적힌 문구는 읽을 수 있는 부분만 그대로 옮기세요. 불분명한 규격, 효능, 사용법을 추측하지 마세요.',
      'Briefly describe visible product geometry, proportions, colors, materials, components and label placement for a shoot. Transcribe only legible copy. Never infer specifications, benefits or directions.',
    ),
  )
}

export function productAnalysis(graph: Graph, assetId: string) {
  return analysis(graph, assetId, 'product')?.data.resultText
}

type ShootBrief = Pick<CampaignPlan, 'brief' | 'audience' | 'style'> & { details: string }

function shotPrompt({ brief, audience, style, details }: ShootBrief) {
  return [
    t(
      '사진 속 제품과 성인 인물 한 명을 함께 담는 광고 촬영안을 한국어로 제안하세요. 제품의 쓰임과 크기에 맞춰 구도, 손 위치, 조명을 구체적으로 쓰고 확인되지 않은 효능이나 문구를 추가하지 마세요. 배너에는 문구를 넣을 여백을 남기세요.',
      'Plan a shoot in English featuring this product with one adult. Describe framing, hand placement and lighting suited to its scale and use. Avoid unsupported claims or copy. Leave space for copy in the banner.',
    ),
    JSON.stringify({ brief: brief.trim(), audience: audience.trim(), style: style?.trim(), details }),
    t(
      '아래 JSON의 각 값을 두 문장 이내의 장면 지시로 바꿔 주세요. JSON 객체만 반환하세요.',
      'Replace each value below with shot directions in up to two sentences. Return only a JSON object.',
    ),
    JSON.stringify(Object.fromEntries(shotList().map(({ id, title }) => [id, title]))),
  ].join('\n')
}

export function shotPlanGraph(assetId: string, title: string, brief: ShootBrief) {
  return analyzerGraph(assetId, title, 'shots', shotPrompt(brief))
}

function parseShots(raw: string) {
  const text = raw.trim()
  const fenced = text.startsWith('```') && text.endsWith('```')
  let parsed: unknown
  try {
    parsed = JSON.parse(fenced ? text.slice(3, -3).replace(/^json\b/i, '') : text)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const scenes = shotList()
  if (Object.keys(parsed).length !== scenes.length) return null
  const suggestions: Record<string, string> = {}
  for (const { id } of scenes) {
    const text: unknown = Reflect.get(parsed, id)
    if (typeof text !== 'string' || !text.trim() || text.length > 2048) return null
    suggestions[id] = text.trim()
  }
  return suggestions
}

export function shotPlan(graph: Graph, assetId: string, brief: ShootBrief) {
  const node = analysis(graph, assetId, 'shots', shotPrompt(brief))
  if (!node?.data.resultText) return
  const raw = node.data.resultText
  const source = JSON.stringify([node.id, assetId, node.data.text, raw])
  return { source, shots: parseShots(raw) }
}
