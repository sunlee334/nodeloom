import { useState } from 'react'
import { Check, Clapperboard, ScanEye, UserRoundPlus } from 'lucide-react'
import { language, t } from '../../shared/i18n'
import { photoKey, productCategories } from '../../shared/graph/campaign'
import {
  productCategoryKeys,
  type Asset,
  type BrandPreset,
  type Data,
  type Graph,
  type InfluencerProfile,
  type ProductCategory,
  type Workspace,
} from '../../shared/model'
import { uid } from '../api'
import { Dialog, type PanelProps } from '../app/Dialogs'
import { active, type SaveState } from '../app/workspace'
import { profileNameTaken, upsertProfile } from '../character/profiles'
import { useCharacterPhotos } from '../character/useCharacterPhotos'
import {
  campaignGraph,
  portraitGraph,
  productAnalysisGraph,
  productAnalysis,
  shotList,
  shotPlan,
  shotPlanGraph,
} from './graph'
import { BrandEditor, noBrand } from './BrandEditor'
import './director.css'

type Props = PanelProps & {
  visible: boolean
  workspace: Workspace
  assets: Record<string, Asset>
  saveBrands: (brands: BrandPreset[]) => void
  saveState: SaveState
  saveProfiles: (profiles: InfluencerProfile[]) => void
  insert: (graph: Graph) => void
}

type Photo = { id: string; title: string; product?: Data['product'] }

function Photos({
  photos,
  label,
  selection,
  toggle,
  disabled,
}: {
  photos: Photo[]
  label: string
  selection: string[]
  toggle: (photo: Photo) => void
  disabled: (id: string) => boolean
}) {
  return (
    <div className="ad-photos" role="group" aria-label={label}>
      {photos.map((photo) => (
        <button
          key={photo.id}
          aria-pressed={selection.includes(photo.id)}
          title={photo.title}
          disabled={disabled(photo.id)}
          onClick={() => toggle(photo)}
        >
          <img src={`/api/assets/${encodeURIComponent(photo.id)}/thumb?size=small`} alt="" loading="lazy" />
          <span>{photo.title}</span>
          {selection.includes(photo.id) && <Check />}
        </button>
      ))}
    </div>
  )
}

const blank: InfluencerProfile = { id: '', name: '', assetIds: [], appearance: '' }
const categoryOptions = [undefined, ...productCategoryKeys]
const noProduct: { id: string; details: string; category?: ProductCategory } = { id: '', details: '' }

export function Director({
  visible,
  workspace,
  assets,
  saveState,
  saveProfiles,
  saveBrands,
  insert,
  close,
  feedback,
}: Props) {
  const [profile, setProfile] = useState(blank)
  const [product, setProduct] = useState(noProduct)
  const [brand, setBrand] = useState(noBrand)
  const [brief, setBrief] = useState('')
  const [audience, setAudience] = useState('')
  const [selected, setSelected] = useState(['lifestyle', 'studio'])
  const [applied, setApplied] = useState<string>()
  const [edits, setEdits] = useState<Record<string, string>>({})
  const { assetIds } = profile
  const portraitsCheck = useCharacterPhotos(visible ? assetIds : [])
  const productCheck = useCharacterPhotos(visible && assetIds.length && product.id ? [product.id] : [])
  if (!visible) return null

  const profiles = workspace.profiles ?? []
  const canvas = active(workspace)
  const photos = new Map<string, Photo>()
  for (const { data } of canvas.nodes) {
    const id = data.kind === 'image' ? data.assetId : data.selected
    if (!id) continue
    const info = data.product?.assetId === id ? data.product : photos.get(id)?.product
    photos.set(id, { id, title: assets[id]?.name.replace(/\.[a-z0-9]+$/i, '') || data.title, product: info })
  }
  const products = [...photos.values()]
  for (const p of [...profiles, profile]) {
    p.assetIds.forEach((id, i) => {
      if (!photos.has(id)) photos.set(id, { id, title: assets[id]?.name ?? `${p.name} ${i + 1}` })
    })
  }
  const portraits = new Set(assetIds.map(photoKey))
  const item = products.find((p) => p.id === product.id)
  const analysis = item && productAnalysis(canvas, item.id)
  const guidance = product.category && productCategories[product.category][language()]
  const details = [guidance, product.details.trim()].filter(Boolean).join('\n')
  const shoot = { brief, audience, style: brand.style, details }
  const plan = item && shotPlan(canvas, item.id, shoot)
  const suggestions = plan?.source === applied ? plan?.shots : undefined
  const scenes = shotList().map((shot) => ({
    ...shot,
    text: edits[shot.id] ?? suggestions?.[shot.id] ?? shot.text,
    suggested: !!suggestions && edits[shot.id] === undefined,
  }))
  const shots = scenes.filter((s) => selected.includes(s.id))
  const photoCheck = portraitsCheck.issue ? portraitsCheck : item && productCheck
  function sceneIssue() {
    if (!assetIds.length) return t('인물 사진을 선택하세요.', 'Choose a portrait.')
    if (photoCheck?.issue) return photoCheck.issue
    if (!item) return t('제품 사진을 선택하세요.', 'Choose a product photo.')
    if (portraitsCheck.photos?.some((photo) => photo.hash === productCheck.photos?.[0].hash))
      return t(
        '인물과 제품에 서로 다른 원본 사진을 사용하세요.',
        'Use different photos for the person and product.',
      )
    if (details.length > 4096)
      return t(
        '제품 설명과 분류 지시를 4,096자 이내로 줄이세요.',
        'Limit the description and category guidance to 4,096 characters.',
      )
    if (!shots.length) return t('장면을 하나 이상 선택하세요.', 'Choose at least one shot.')
    if (shots.some((s) => !s.text.trim()))
      return t('선택한 장면의 지시를 작성하세요.', 'Describe each selected shot.')
    return ''
  }
  const issue = sceneIssue()

  const original = profiles.find((p) => p.id === profile.id)
  const duplicate = profileNameTaken(profiles, profile.name, profile.id)
  const saveError = typeof saveState === 'object' ? saveState : undefined
  const conflict = saveError?.kind === 'conflict'
  const saved = original === profile && saveState === 'saved'
  const saving = original === profile && saveState === 'saving'
  const canSave =
    !!profile.name.trim() && !!portraitsCheck.photos && !duplicate && !saved && !saving && !conflict
  function saveLabel() {
    if (!original) return t('프로필 저장', 'Save profile')
    if (saved) return t('저장한 프로필', 'Saved profile')
    if (saving) return t('프로필 저장 중…', 'Saving profile…')
    if (saveError?.kind === 'failed') return t('저장 다시 시도', 'Retry save')
    return t('프로필 업데이트', 'Update profile')
  }
  function save() {
    const next = { ...profile, id: profile.id || uid(), name: profile.name.trim() }
    saveProfiles(upsertProfile(profiles, next))
    setProfile(next)
  }

  return (
    <Dialog title={t('광고 디렉터', 'Ad director')} wide close={close} feedback={feedback}>
      <div className="ad-director">
        <section>
          <h3 className="ad-profile-title">
            {t('인플루언서', 'Influencer')}
            {original && (
              <button
                disabled={conflict}
                onClick={() => {
                  if (
                    !window.confirm(
                      t(
                        `‘${original.name}’ 프로필을 삭제할까요? 원본 사진과 이미 만든 장면은 그대로 유지됩니다.`,
                        `Delete the “${original.name}” profile? Original photos and existing shots will be kept.`,
                      ),
                    )
                  )
                    return
                  saveProfiles(profiles.filter((p) => p.id !== original.id))
                  setProfile(blank)
                }}
              >
                {t('프로필 삭제', 'Delete profile')}
              </button>
            )}
          </h3>
          <div className="ad-pair">
            <select
              data-initial-focus
              aria-label={t('저장한 프로필', 'Saved profiles')}
              value={profile.id}
              onChange={(e) => {
                const next = profiles.find((p) => p.id === e.target.value) ?? blank
                if (next.assetIds.some((id) => photoKey(id) === photoKey(product.id))) setProduct(noProduct)
                setProfile(next)
              }}
            >
              <option value="">{t('새 프로필', 'New profile')}</option>
              {profiles.map((p) => (
                <option value={p.id} key={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <input
              aria-label={t('프로필 이름', 'Profile name')}
              maxLength={128}
              placeholder={t('프로필 이름', 'Profile name')}
              value={profile.name}
              onChange={(e) => setProfile({ ...profile, name: e.target.value })}
            />
          </div>
          <textarea
            aria-label={t('인물 외형', 'Appearance')}
            rows={2}
            maxLength={2048}
            value={profile.appearance}
            placeholder={t('유지할 얼굴 특징, 헤어스타일, 분위기', 'Facial features, hair and mood to keep')}
            onChange={(e) => setProfile({ ...profile, appearance: e.target.value })}
          />
          <div className="ad-pair">
            <button onClick={() => insert(portraitGraph(profile.appearance))}>
              <UserRoundPlus />
              {t('인물 생성기 추가', 'Add portrait generator')}
            </button>
            <button disabled={!canSave} onClick={save}>
              {saveLabel()}
            </button>
          </div>
          {saveError && <small role="alert">{saveError.message}</small>}
          {duplicate && (
            <small role="alert">{t('다른 프로필 이름을 입력하세요.', 'Use a different profile name.')}</small>
          )}
          <p>
            {t('같은 인물의 사진만 선택하세요.', 'Choose photos of the same person.')} {assetIds.length}/15
          </p>
          <Photos
            photos={[...photos.values()]}
            label={t('인물 사진', 'Portraits')}
            selection={assetIds}
            disabled={(id) =>
              !assetIds.includes(id) &&
              (portraits.has(photoKey(id)) ||
                assetIds.length >= 15 ||
                (!!item && photoKey(item.id) === photoKey(id)))
            }
            toggle={({ id }) =>
              setProfile({
                ...profile,
                assetIds: assetIds.includes(id) ? assetIds.filter((a) => a !== id) : [...assetIds, id],
              })
            }
          />
          <h3>{t('제품', 'Product')}</h3>
          {products.length ? (
            <Photos
              photos={products}
              label={t('제품 사진', 'Product photos')}
              selection={[product.id]}
              disabled={(id) => portraits.has(photoKey(id))}
              toggle={({ id, product: info }) =>
                setProduct(
                  id === product.id
                    ? noProduct
                    : { id, details: info?.details ?? '', category: info?.category?.key },
                )
              }
            />
          ) : (
            <p>
              {t(
                '캔버스에 제품 사진을 추가한 뒤 다시 여세요.',
                'Add a product photo to the canvas and reopen the director.',
              )}
            </p>
          )}
          {item && (
            <>
              <div className="ad-pair">
                <select
                  aria-label={t('제품 분류', 'Product category')}
                  value={categoryOptions.indexOf(product.category)}
                  onChange={(e) =>
                    setProduct({ ...product, category: categoryOptions[e.target.selectedIndex] })
                  }
                >
                  {categoryOptions.map((key, i) => (
                    <option key={key ?? 'general'} value={i}>
                      {key ? productCategories[key].label[language()] : t('일반 제품', 'General')}
                    </option>
                  ))}
                </select>
                <button onClick={() => insert(productAnalysisGraph(item.id, item.title))}>
                  <ScanEye />
                  {t('분석 노드 추가', 'Add analyzer')}
                </button>
              </div>
              {guidance && <small>{guidance}</small>}
              {analysis ? (
                <details>
                  <summary>{t('분석 결과 검토', 'Review analysis')}</summary>
                  <p>{analysis}</p>
                  <button onClick={() => setProduct({ ...product, details: analysis })}>
                    {t('제품 설명을 분석 결과로 교체', 'Replace description with analysis')}
                  </button>
                </details>
              ) : (
                <small>
                  {t(
                    '분석 노드를 실행하고 여기서 결과를 검토할 수 있습니다.',
                    'Run the analyzer on the canvas and return here to review its result.',
                  )}
                </small>
              )}
              <textarea
                rows={3}
                aria-label={t('제품 설명', 'Product description')}
                placeholder={t('제품명, 용량, 라벨과 사용 방법', 'Name, size, label and usage')}
                value={product.details}
                maxLength={4096}
                onChange={(e) => setProduct({ ...product, details: e.target.value })}
              />
            </>
          )}
        </section>
        <section>
          <h3>{t('광고 기획', 'Campaign brief')}</h3>
          <input
            value={brief}
            aria-label={t('광고 목적', 'Campaign goal')}
            placeholder={t('광고 목적 · 신제품 소개', 'Goal · Product launch')}
            maxLength={512}
            onChange={(e) => setBrief(e.target.value)}
          />
          <input
            value={audience}
            aria-label={t('대상 고객', 'Audience')}
            placeholder={t('대상 고객 · 주말 등산객', 'Audience · Weekend hikers')}
            maxLength={512}
            onChange={(e) => setAudience(e.target.value)}
          />
          <BrandEditor brands={workspace.brands ?? []} draft={brand} edit={setBrand} save={saveBrands} />
          <h3>
            {t('촬영 장면', 'Shot list')} · {shots.length}/{scenes.length}
          </h3>
          {item && (
            <>
              <button
                className="ad-planner"
                onClick={() => insert(shotPlanGraph(item.id, item.title, shoot))}
              >
                <Clapperboard />
                {t('AI 촬영안 노드 추가', 'Add AI shot planner')}
              </button>
              {!plan && (
                <small>
                  {t(
                    '노드를 실행하면 제품 사진과 기획을 보냅니다. 여기로 돌아와 촬영안을 검토하세요.',
                    'Run the node to send the product photo and brief, then return to review its shot plan.',
                  )}
                </small>
              )}
              {plan && !plan.shots && (
                <small role="alert">
                  {t(
                    '촬영안 형식을 읽을 수 없습니다. 노드를 다시 실행하거나 장면 지시를 직접 작성하세요.',
                    'Could not read the plan. Run the planner again or edit the shot directions below.',
                  )}
                </small>
              )}
              {plan?.shots && (
                <details>
                  <summary>{t('AI 촬영안 검토', 'Review AI shot plan')}</summary>
                  <p>{scenes.map(({ id, title }) => title + ' · ' + plan.shots?.[id]).join('\n\n')}</p>
                  <small>{t('직접 편집한 장면은 유지합니다.', 'Your manual edits take priority.')}</small>
                  <button onClick={() => setApplied(suggestions ? undefined : plan.source)}>
                    {suggestions
                      ? t('기본 장면으로 복원', 'Restore default shots')
                      : t('촬영안 적용', 'Apply shot plan')}
                  </button>
                </details>
              )}
            </>
          )}
          {scenes.map(({ id, title, text }) => {
            const checked = selected.includes(id)
            return (
              <div className="ad-shot" key={id} data-selected={checked}>
                <label>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setSelected(checked ? selected.filter((x) => x !== id) : [...selected, id])
                    }
                  />
                  {title}
                </label>
                {checked && (
                  <textarea
                    rows={3}
                    aria-label={title + t(' 장면 지시', ' shot instructions')}
                    maxLength={2048}
                    value={text}
                    onChange={(e) => setEdits({ ...edits, [id]: e.target.value })}
                  />
                )}
              </div>
            )
          })}
        </section>
      </div>
      <footer className="ad-director-actions">
        <small role="status">
          {issue || t('노드를 추가한 뒤 실행할 때 승인합니다.', 'Approve requests when you run the nodes.')}
        </small>
        {photoCheck?.retry && (
          <button onClick={photoCheck.retry}>{t('사진 다시 확인', 'Check photos again')}</button>
        )}
        <button
          className="solid"
          disabled={!!issue}
          onClick={() =>
            item &&
            insert(
              campaignGraph({
                profile,
                brief,
                style: brand.style,
                audience,
                shots,
                product: {
                  title: item.title,
                  assetId: item.id,
                  details: product.details.trim(),
                  category: product.category,
                },
              }),
            )
          }
        >
          <Clapperboard />
          {t(`장면 ${shots.length}개 추가`, `Add ${shots.length} shot${shots.length === 1 ? '' : 's'}`)}
        </button>
      </footer>
    </Dialog>
  )
}
