import type { Kind } from '../../shared/model'

type NodeType = {
  title: string
  description: string
  input?: 'image' | 'text' | 'both'
  output?: 'image' | 'text'
}

export const nodeCatalog: Record<Kind, NodeType> = {
  image: { title: 'Image', description: '참조 이미지', output: 'image' },
  prompt: { title: 'Prompt', description: '프롬프트 입력', input: 'both', output: 'text' },
  generate: { title: 'Image Generator', description: '이미지 생성 및 편집', input: 'both', output: 'image' },
  assistant: { title: 'AI Assistant', description: '프롬프트 다듬기', input: 'text', output: 'text' },
  analyze: { title: 'Image Analyzer', description: '이미지 분석', input: 'image', output: 'text' },
  merge: { title: 'Text Merge', description: '텍스트 합치기', input: 'text', output: 'text' },
  compare: { title: 'Compare', description: '시안 비교', input: 'image', output: 'image' },
  upscale: { title: 'Upscaler', description: '로컬 2배 확대', input: 'image', output: 'image' },
  output: { title: 'Output', description: '원본 다운로드', input: 'image' },
  note: { title: 'Note', description: '메모' },
  group: { title: 'Group', description: '선택 영역 그룹화' },
}
