import type { Kind } from '../../shared/model'
import { t } from '../i18n'

type NodeType = {
  title: string
  description: string
  input?: 'image' | 'text' | 'both'
  output?: 'image' | 'text'
}

function node(
  title: string,
  ko: string,
  en: string,
  ports: Pick<NodeType, 'input' | 'output'> = {},
): NodeType {
  return {
    title,
    get description() {
      return t(ko, en)
    },
    ...ports,
  }
}

export const nodeCatalog: Record<Kind, NodeType> = {
  image: node('Image', '참조 이미지', 'Reference image', { output: 'image' }),
  prompt: node('Prompt', '프롬프트 입력', 'Write a prompt', { input: 'both', output: 'text' }),
  generate: node('Image Generator', '이미지 생성 및 편집', 'Generate and edit images', {
    input: 'both',
    output: 'image',
  }),
  assistant: node('AI Assistant', '프롬프트 다듬기', 'Refine a prompt', { input: 'text', output: 'text' }),
  analyze: node('Image Analyzer', '이미지 분석', 'Analyze images', { input: 'image', output: 'text' }),
  merge: node('Text Merge', '텍스트 합치기', 'Merge text', { input: 'text', output: 'text' }),
  compare: node('Compare', '시안 비교', 'Compare variations', { input: 'image', output: 'image' }),
  upscale: node('Upscaler', '로컬 2배 확대', 'Upscale 2× locally', { input: 'image', output: 'image' }),
  output: node('Output', '원본 다운로드', 'Download original', { input: 'image' }),
  note: node('Note', '메모', 'Add a note'),
  group: node('Group', '선택 영역 그룹화', 'Group selection'),
}
