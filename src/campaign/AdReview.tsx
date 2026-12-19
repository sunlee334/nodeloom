import { useState } from 'react'
import { ScanEye } from 'lucide-react'
import { t } from '../../shared/i18n'
import { imageRole, photoKey } from '../../shared/graph/campaign'
import { imageInputs } from '../../shared/graph/engine'
import type { Asset, Graph, InfluencerProfile } from '../../shared/model'
import { Dialog, type PanelProps } from '../app/Dialogs'
import { block, wire } from '../canvas/graph'
import { ExportPreview } from './ExportPreview'
import './review.css'

type Props = PanelProps & {
  canvas: Graph
  profiles?: InfluencerProfile[]
  assets: Record<string, Asset>
  insert: (graph: Graph) => void
}

type Photo = { id: string; name: string; title?: string }
type Sources = { artwork: string; person: string; product: string; manual?: boolean }

function reviewGraph({ artwork, person, product }: Sources): Graph {
  const photos = [
    block('image', 0, 0, { assetId: person, title: t('인물 원본', 'Portrait'), role: '인물' }),
    block('image', 0, 430, { assetId: product, title: t('제품 원본', 'Product photo'), role: '제품' }),
    block('image', 0, 860, { assetId: artwork, title: t('광고 시안', 'Ad draft'), role: '시안' }),
  ]
  const [face, item, ad] = photos.map((n) => '@[' + n.id + ']')
  const analyzer = block('analyze', 360, 330, {
    title: t('광고 검수', 'Ad review'),
    campaign: true,
    text: t(
      `광고 시안 ${ad}을 검수하세요. ${face}와 얼굴 특징, 피부 톤과 머리 모양을 비교하고, ${item}과 제품의 비율, 색상, 로고, 라벨 문구를 비교하세요. 손가락, 제품과 손의 접촉, 그림자도 확인하세요. 항목별로 일치, 수정 필요, 확인 불가 중 하나를 고르고 보이는 근거와 수정 방법을 간결하게 적으세요. 읽히지 않는 문구는 추측하지 마세요.`,
      `Review the ad draft ${ad}. Compare facial features, skin tone and hair to ${face}. Compare product proportions, colors, logo and label copy to ${item}. Check fingers, grip and contact shadows. For each check, report a match, a needed correction or uncertainty. Give visible evidence and a brief fix. Never guess illegible text.`,
    ),
  })
  return { nodes: [...photos, analyzer], edges: photos.map((photo) => wire(photo, analyzer.id)) }
}

function choices(canvas: Graph, profiles: InfluencerProfile[], assets: Record<string, Asset>) {
  const photos = new Map<string, Photo>()
  const results = canvas.nodes.filter(
    ({ data }) => data.selected && ['generate', 'upscale', 'compare'].includes(data.kind),
  )
  const originals = canvas.nodes.filter(({ data }) => data.kind === 'image' && data.assetId)
  const names = new Map<string, number>()
  for (const { data } of [...results, ...originals]) {
    const id = data.kind === 'image' ? data.assetId! : data.selected!
    if (photos.has(id)) continue
    const name = assets[id]?.name ?? data.title
    photos.set(id, { id, name, title: data.title })
    names.set(name, (names.get(name) ?? 0) + 1)
  }
  const artworks = [...photos.values()]
  artworks.forEach((photo, i) => {
    if (names.get(photo.name)! > 1) photo.name = `${photo.title} · ${photo.name} (${i + 1})`
  })
  for (const { name, assetIds } of profiles) {
    assetIds.forEach((id, i) => {
      if (!photos.has(id)) photos.set(id, { id, name: name + ' ' + (i + 1) })
    })
  }
  function select(artwork: string): Sources {
    const matches = results.filter((n) => n.data.selected === artwork)
    const [result] = matches
    const asset = assets[artwork]
    const manual = result
      ? matches.length > 1 ||
        result.data.kind !== 'generate' ||
        result.data.stale ||
        !result.data.batch?.includes(artwork)
      : !asset ||
        asset.sample ||
        asset.model ||
        canvas.nodes.some(({ data }) => data.history?.includes(artwork) || data.batch?.includes(artwork))
    if (manual) return { artwork, person: '', product: '', manual: true }
    const references = result ? imageInputs(canvas, result.id) : originals
    function reference(role: string, exclude = '') {
      const candidates = new Set<string>()
      for (const { data } of references) {
        const id = data.assetId
        if (
          id &&
          id !== artwork &&
          photoKey(id) !== photoKey(exclude) &&
          imageRole(data.role)?.role === role
        ) {
          if (result && role === '인물') return id
          candidates.add(id)
        }
      }
      return candidates.size === 1 ? [...candidates][0] : ''
    }
    const person = reference('인물')
    return { artwork, person, product: reference('제품', person) }
  }
  const initial = results.find((n) => n.selected) ?? results.find((n) => n.data.campaign)
  return {
    artworks,
    portraits: [...photos.values()],
    select,
    initial: select(initial?.data.selected ?? artworks[0]?.id ?? ''),
  }
}

export function AdReview({ canvas, assets, profiles, insert, close, feedback }: Props) {
  const [list] = useState(() => choices(canvas, profiles ?? [], assets))
  const [sources, setSources] = useState(list.initial)
  const { artwork, person, product } = sources
  function reference(key: 'person' | 'product', label: string, options: Photo[]) {
    const id = sources[key]
    const other = photoKey(key === 'person' ? product : person)
    const src = '/api/assets/' + encodeURIComponent(id)
    return (
      <div>
        <label>
          {label}
          <select value={id} onChange={(e) => setSources({ ...sources, [key]: e.target.value })}>
            <option value="">{t('선택 안 함', 'None')}</option>
            {options
              .filter((photo) => photo.id !== artwork && photoKey(photo.id) !== other)
              .map((photo) => (
                <option value={photo.id} key={photo.id}>
                  {photo.name}
                </option>
              ))}
          </select>
        </label>
        {id ? (
          <a href={src} target="_blank" rel="noreferrer" title={t('원본 열기', 'Open original')}>
            <img src={src} alt={label} />
          </a>
        ) : (
          <div className="ad-no-ref">{t('참조를 선택하세요', 'Choose a reference')}</div>
        )}
      </div>
    )
  }
  return (
    <Dialog title={t('광고 검수 및 내보내기', 'Ad review and export')} wide close={close} feedback={feedback}>
      {!artwork ? (
        <p>
          {t(
            '캔버스에 이미지를 넣거나 생성 결과를 선택하세요.',
            'Add an image to the canvas or select a generated result.',
          )}
        </p>
      ) : (
        <ExportPreview key={artwork + '/' + product} artwork={artwork} product={product}>
          <label>
            {t('검수할 시안', 'Ad draft')}
            <select
              data-initial-focus
              value={artwork}
              onChange={(e) => setSources(list.select(e.target.value))}
            >
              {list.artworks.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          {sources.manual && (
            <small role="status">
              {t(
                '이 시안의 입력을 확인할 수 없습니다. 원본을 직접 선택하세요.',
                'The inputs for this draft are uncertain. Choose its original references.',
              )}
            </small>
          )}
          <div className="ad-originals">
            {reference('person', t('인물 원본', 'Portrait'), list.portraits)}
            {reference('product', t('제품 원본', 'Product photo'), list.artworks)}
          </div>
          <small>
            {t(
              '인물과 제품에 서로 다른 원본 사진을 사용하세요.',
              'Use different photos for the person and product.',
            )}
          </small>
          <div className="ad-checks" key={person}>
            <strong>{t('시안 직접 검수', 'Review the original draft')}</strong>
            <label>
              <input type="checkbox" />
              {t('얼굴 특징과 피부 톤', 'Facial features and skin tone')}
            </label>
            <label>
              <input type="checkbox" />
              {t('손가락, 접촉과 그림자', 'Fingers, grip and shadows')}
            </label>
            <label>
              <input type="checkbox" />
              {t('제품 형태, 색상, 로고와 라벨', 'Product shape, colors, logo and label')}
            </label>
          </div>
          <button
            disabled={!person || !product || photoKey(person) === photoKey(product)}
            onClick={() => insert(reviewGraph(sources))}
          >
            <ScanEye />
            {t('검수 노드 추가', 'Add review node')}
          </button>
          <small>
            {t(
              '노드를 실행하면 합성 전 시안과 두 원본을 비교합니다. 닫기 전에 편집본을 다운로드하세요.',
              'Run the node to compare the original draft with both references. Download edits before closing.',
            )}
          </small>
        </ExportPreview>
      )}
    </Dialog>
  )
}
