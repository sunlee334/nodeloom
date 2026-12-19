import { t } from '../../shared/i18n'
import type { BrandPreset } from '../../shared/model'
import { uid } from '../api'

export const noBrand: BrandPreset = { id: '', name: '', style: '' }

type Props = {
  brands: BrandPreset[]
  draft: BrandPreset
  edit: (brand: BrandPreset) => void
  save: (brands: BrandPreset[]) => void
}

export function BrandEditor({ brands, draft, edit, save }: Props) {
  const { id, name, style } = draft
  const duplicate = brands.some((b) => b.id !== id && b.name === name.trim())
  function store() {
    const next = { id: id || uid(), name: name.trim(), style: style.trim() }
    save(id ? brands.map((b) => (b.id === id ? next : b)) : [...brands, next])
    edit(next)
  }
  function remove() {
    if (
      !window.confirm(
        t(
          '저장한 브랜드 프리셋을 삭제할까요? 기존 장면은 유지됩니다.',
          'Delete this saved brand preset? Existing shots will stay as they are.',
        ),
      )
    )
      return
    save(brands.filter((b) => b.id !== id))
    edit(noBrand)
  }

  return (
    <details className="ad-brand">
      <summary>
        {t('브랜드 프리셋', 'Brand presets')}
        {style.trim() && <small> · {name.trim() || t('직접 입력', 'Custom')}</small>}
      </summary>
      <div className="ad-pair">
        <select
          aria-label={t('저장한 브랜드', 'Saved brands')}
          value={id}
          onChange={(e) => edit(brands.find((b) => b.id === e.target.value) ?? noBrand)}
        >
          <option value="">{t('새 브랜드', 'New brand')}</option>
          {brands.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
        <input
          aria-label={t('브랜드 이름', 'Brand name')}
          maxLength={128}
          placeholder={t('브랜드 이름', 'Brand name')}
          value={name}
          onChange={(e) => edit({ ...draft, name: e.target.value })}
        />
      </div>
      <textarea
        aria-label={t('브랜드 스타일', 'Brand style')}
        maxLength={2048}
        rows={2}
        placeholder={t('사진 분위기, 조명, 색상, 피할 표현', 'Mood, lighting, colors and what to avoid')}
        value={style}
        onChange={(e) => edit({ ...draft, style: e.target.value })}
      />
      {duplicate && (
        <small role="alert">{t('다른 브랜드 이름을 입력하세요.', 'Choose a different brand name.')}</small>
      )}
      <div className="ad-pair">
        <button
          disabled={!name.trim() || !style.trim() || duplicate || brands.includes(draft)}
          onClick={store}
        >
          {id ? t('브랜드 업데이트', 'Update brand') : t('브랜드 저장', 'Save brand')}
        </button>
        {id && <button onClick={remove}>{t('브랜드 삭제', 'Delete brand')}</button>}
      </div>
      <small>
        {t(
          '현재 스타일을 새 장면의 공통 광고 지시에 복사합니다.',
          'New shots copy this style into the shared brief.',
        )}
      </small>
    </details>
  )
}
