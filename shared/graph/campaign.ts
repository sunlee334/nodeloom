import { t, type Language } from '../i18n.ts'
import type { Data, Preservation, ProductCategory } from '../model'
import { faceRole } from './guidance.ts'

export const productCategories = {
  beauty: {
    label: { ko: '뷰티', en: 'Beauty' },
    ko: '용기 정면과 뚜껑이 보이게 하고 피부는 자연스럽게 표현하세요.',
    en: 'Show the packaging and cap clearly and keep natural skin texture.',
  },
  fashion: {
    label: { ko: '패션', en: 'Fashion' },
    ko: '소재의 결, 봉제선과 착용했을 때의 비율을 살리세요.',
    en: 'Show the material, stitching and fit at realistic scale.',
  },
  food: {
    label: { ko: '식음료', en: 'Food & drink' },
    ko: '포장과 내용물의 실제 색과 질감을 유지하고 재료를 지어내지 마세요.',
    en: 'Keep the true colors and textures of the packaging and contents. Do not invent ingredients.',
  },
  electronics: {
    label: { ko: '전자기기', en: 'Electronics' },
    ko: '기기의 버튼, 단자와 화면 비율을 유지하고 실제 크기에 맞춰 연출하세요.',
    en: 'Preserve buttons, ports, screen proportions and realistic scale.',
  },
} satisfies Record<ProductCategory, Record<Language, string> & { label: Record<Language, string> }>

type Role = {
  role: string
  english: string
  instruction: string
  required?: boolean
  options?: { key: Preservation; label: [string, string]; instruction?: string }[]
}

export const imageRoles: Role[] = [
  {
    role: '인물',
    english: 'Person',
    required: true,
    instruction: '인물만 참조하고 사진의 배경은 제외하세요.',
    options: [{ key: 'identity', label: ['얼굴', 'Face'] }],
  },
  {
    role: '제품',
    english: 'Product',
    required: true,
    instruction: '제품만 참조하고 사진의 배경과 소품을 복제하지 마세요.',
    options: [
      { key: 'shape', label: ['형태', 'Shape'], instruction: '제품의 형태, 비율과 재질을 유지하세요.' },
      { key: 'color', label: ['색상', 'Color'], instruction: '제품의 색상을 유지하세요.' },
      {
        key: 'label',
        label: ['라벨', 'Label'],
        instruction: '로고와 라벨의 위치 및 문구를 유지하고 새 문구를 만들지 마세요.',
      },
    ],
  },
  { role: '의상', english: 'Outfit', instruction: '의상 디자인과 소재만 참고하고 모델의 외모는 제외하세요.' },
  { role: '배경', english: 'Background', instruction: '공간과 환경만 참고하고 인물과 제품은 제외하세요.' },
  {
    role: '포즈',
    english: 'Pose',
    instruction: '자세와 손 위치만 참고하고 모델의 얼굴과 의상은 제외하세요.',
  },
  { role: '화풍', english: 'Style', instruction: '색감과 조명만 참고하고 피사체는 복제하지 마세요.' },
  {
    role: '구도',
    english: 'Composition',
    instruction: '카메라 위치와 화면 구도만 참고하고 피사체는 복제하지 마세요.',
  },
  { role: '사물', english: 'Object', instruction: '소품으로만 사용하고 광고 제품과 혼동하지 마세요.' },
]

export function imageRole(role?: string) {
  if (typeof role !== 'string') return
  const name = faceRole.test(role) ? '인물' : role.trim().toLowerCase()
  return imageRoles.find((item) => item.role === name || item.english.toLowerCase() === name)
}

export function generationGuidance(data: Data) {
  return data.guidance ?? { facePriority: data.campaign === true, naturalPhoto: false }
}

export function campaignIdentity(positions: ReadonlySet<number>) {
  return (
    `얼굴 일관성을 최우선으로 한다. 얼굴 기준은 이미지 ${[...positions].join(', ')}이다. ` +
    (positions.size > 1 ? '이 사진들은 한 사람을 여러 각도에서 촬영한 것이다. ' : '') +
    '이 인물의 얼굴 골격, 눈매와 눈 사이 거리, 코와 입술의 형태, 턱선, 점의 위치와 피부톤을 유지한다. ' +
    '다른 참조의 얼굴 특징은 섞지 않는다.'
  )
}

export function campaignInstruction(data: Data) {
  const policy = imageRole(data.role)
  if (!policy) return ''
  const instructions = [policy.instruction]
  for (const option of policy.options ?? []) {
    if (option.instruction && data.preserve?.[option.key] !== false) instructions.push(option.instruction)
  }
  if (policy.role === '제품' && data.product && data.product.assetId === data.assetId) {
    const { category, details } = data.product
    const guidance = category && productCategories[category.key][category.language]
    instructions.push([guidance, details.trim()].filter(Boolean).join('\n'))
  }
  return instructions.join(' ')
}

export function shotProductIssue(target: Data, sources: Data[]) {
  const products = sources.filter((data) => data.kind === 'image' && imageRole(data.role)?.role === '제품')
  const current = products.length === 1 ? products[0].assetId : undefined
  if (!current || (target.kind === 'analyze' && sources.length !== 1)) {
    return {
      warning: t(
        'AI 촬영안에는 제품 원본 한 장을 연결하세요.',
        'Connect one original product photo for the AI shot plan.',
      ),
    }
  }
  if (current === target.shotProductId) return
  if (target.kind === 'analyze') {
    return {
      warning: t(
        '제품이 바뀌었습니다. 광고 디렉터에서 AI 촬영안 노드를 다시 추가하세요.',
        'The product changed. Add a new AI shot planner in the ad director.',
      ),
    }
  }
  return {
    warning: t(
      '제품이 바뀌었습니다. 이전 제품의 장면 지시를 확인하고 수정하세요.',
      'The product changed. Review the previous shot directions and edit as needed.',
    ),
    rebindProduct: current,
  }
}

export function photoKey(id: string) {
  return id.replace(/^sample-(?=[0-9a-f]{64}$)/, '')
}

export function isAdReview(data: Data) {
  if (data.kind !== 'analyze') return false
  if (data.campaign !== undefined) return data.campaign
  // Earlier review templates have no flag. Match both fields so a title alone never changes ordinary analysis.
  const text = data.text ?? ''
  return (
    (data.title === '광고 검수' && text.startsWith('광고 시안 @[')) ||
    (data.title === 'Ad review' && text.startsWith('Review the ad draft @['))
  )
}

export function missingCampaignReferences(
  sources: Data[],
  target: Data['kind'],
  hashes?: ReadonlyMap<string, string>,
) {
  const assigned = new Map<string, Role>()
  for (const source of sources) {
    if (source.kind !== 'image' || !source.assetId) continue
    const role = imageRole(source.role)
    if (!role?.required) continue
    const key = hashes ? hashes.get(source.assetId) : photoKey(source.assetId)
    if (!key) {
      return t(
        '생성 경로에 선택한 입력 이미지가 없습니다.',
        'The selected input image is missing from the saved workflow.',
      )
    }
    const previous = assigned.get(key)
    if (previous && previous !== role) {
      return t(
        '인물과 제품에 서로 다른 원본 사진을 사용하세요.',
        'Use different photos for the person and product.',
      )
    }
    assigned.set(key, role)
  }
  const roles = new Set(assigned.values())
  const missing = imageRoles.filter((role) => role.required && !roles.has(role))
  if (!missing.length) return
  if (target === 'analyze') {
    return t(
      '검수 노드에 인물과 제품 역할의 원본 사진을 연결하세요.',
      'Connect the original person and product photos to the review node and check their roles.',
    )
  }
  const names = missing.map(({ role, english }) => t(role, english)).join(' · ')
  return t(
    `${names} 역할의 원본 Image를 생성기 또는 공통 Prompt에 연결하세요.`,
    `Connect original Image nodes with these roles to the generator or shared Prompt: ${names}.`,
  )
}
