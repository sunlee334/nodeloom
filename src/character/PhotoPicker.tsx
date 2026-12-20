import { useState, type ReactNode } from 'react'
import { Check, Images, Search } from 'lucide-react'
import { photoKey } from '../../shared/graph/campaign'
import { t } from '../../shared/i18n'
import type { Asset, Canvas, InfluencerProfile } from '../../shared/model'
import { ImageGrid } from '../app/ImageGrid'
import { useLibrary } from '../app/LibraryGrid'
import { referencedAssets } from '../../shared/canvas'
import { CharacterUpload } from './CharacterUpload'

type Photo = { id: string; name: string }

export type PhotoSource = {
  canvas: Canvas
  profiles: InfluencerProfile[]
  assets: Record<string, Asset>
  paged: boolean
  addAssets: (assets: Asset[]) => void
}

type Props = PhotoSource & {
  savingProfile: boolean
  disableProfileApply: boolean
  selected: string[]
  excluded: string[]
  limit: number
  choose: (id: string) => void
  applyProfile?: (profile: InfluencerProfile) => void
  children?: ReactNode
}

export function Thumb({ id }: { id: string }) {
  return <img src={`/api/assets/${encodeURIComponent(id)}/thumb?size=small`} loading="lazy" alt="" />
}

function LibraryPhotos({
  assets,
  paged,
  render,
}: Pick<PhotoSource, 'assets' | 'paged'> & { render: (photo: Asset) => ReactNode }) {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('all')
  const library = useLibrary(
    paged ? [] : Object.values(assets).sort((a, b) => b.created - a.created),
    paged,
    search,
    filter,
  )
  return (
    <>
      <div className="row">
        <label className="search">
          <Search />
          <input
            type="search"
            aria-label={t('라이브러리 검색', 'Search library')}
            placeholder={t('이름, 폴더, 태그', 'Name, folder, tag')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <select
          aria-label={t('이미지 필터', 'Image filter')}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="all">{t('전체', 'All')}</option>
          <option value="generated">{t('생성 결과', 'Generated')}</option>
          <option value="favorites">{t('즐겨찾기', 'Favorites')}</option>
        </select>
      </div>
      <ImageGrid key={library.query} items={library.items} total={library.total} onEnd={library.onEnd}>
        {render}
      </ImageGrid>
      {library.error ? (
        <p role="alert">
          {library.error} <button onClick={library.retry}>{t('다시 시도', 'Retry')}</button>
        </p>
      ) : library.loading ? (
        <p role="status">{t('불러오는 중…', 'Loading…')}</p>
      ) : (
        !library.items.length && <p role="status">{t('사진이 없습니다.', 'No photos found.')}</p>
      )}
    </>
  )
}

export function PhotoPicker({
  canvas,
  profiles,
  assets,
  paged,
  addAssets,
  savingProfile,
  disableProfileApply,
  selected,
  excluded,
  limit,
  choose,
  applyProfile,
  children,
}: Props) {
  const tabs = {
    canvas: t('캔버스', 'Canvas'),
    library: t('라이브러리', 'Library'),
    profiles: t('프로필', 'Profiles'),
  }
  const [tab, setTab] = useState<keyof typeof tabs>('canvas')
  const [recent, setRecent] = useState<string[]>([])
  const results = canvas.nodes.flatMap(({ data }) => (data.selected ? [data.selected] : []))
  const ids = [...new Set([...recent, ...results, ...referencedAssets([canvas])])]
  const activeKeys = selected.map(photoKey)
  const excludedKeys = excluded.map(photoKey)
  function tile({ id, name }: Photo, asset?: Asset) {
    const active = activeKeys.includes(photoKey(id))
    const disabled =
      savingProfile || (!active && (selected.length >= limit || excludedKeys.includes(photoKey(id))))
    return (
      <button
        key={id}
        className="character-tile"
        title={name}
        aria-pressed={active}
        disabled={disabled}
        onClick={() => {
          if (asset && !assets[id]) addAssets([asset])
          choose(id)
        }}
      >
        <Thumb id={id} />
        <span>{name}</span>
        {active && <Check aria-hidden />}
      </button>
    )
  }
  return (
    <section className="character-photos">
      <div className="character-import">
        <h3>{t('사진 선택', 'Choose photos')}</h3>
        <CharacterUpload
          addAssets={addAssets}
          onUploaded={(items) => {
            setRecent((prev) => [...items.map((a) => a.id), ...prev])
            setTab('canvas')
          }}
        />
      </div>
      {children}
      <div className="character-switch" role="group" aria-label={t('사진 위치', 'Photo source')}>
        {(Object.keys(tabs) as (keyof typeof tabs)[]).map((key) => (
          <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>
            {tabs[key]}
          </button>
        ))}
      </div>
      {tab === 'canvas' &&
        (ids.length ? (
          <ImageGrid key={recent.length} items={ids}>
            {(id, i) => tile({ id, name: assets[id]?.name || t(`사진 ${i + 1}`, `Photo ${i + 1}`) })}
          </ImageGrid>
        ) : (
          <div className="character-no-photos">
            <Images aria-hidden />
            <p>
              {t(
                '사진을 가져오거나 라이브러리에서 선택하세요.',
                'Import photos or choose them from the library.',
              )}
            </p>
          </div>
        ))}
      {tab === 'library' && (
        <LibraryPhotos assets={assets} paged={paged} render={(asset) => tile(asset, asset)} />
      )}
      {tab === 'profiles' && (
        <div className="character-profiles">
          {!profiles.length && (
            <p>
              {t(
                '일관성 가이드에서 확정한 사진을 프로필로 저장하세요.',
                'Save approved photos as a profile in Consistency guides.',
              )}
            </p>
          )}
          {profiles.map((p) => (
            <section key={p.id} aria-label={p.name}>
              <div className="row">
                <strong>{p.name}</strong>
                {applyProfile && (
                  <button disabled={disableProfileApply} onClick={() => applyProfile(p)}>
                    {t('프로필 적용', 'Use profile')}
                  </button>
                )}
              </div>
              <div className="character-profile-photos">
                {p.assetIds.map((id, i) =>
                  applyProfile ? (
                    <Thumb key={id} id={id} />
                  ) : (
                    tile({ id, name: assets[id]?.name || `${p.name} ${i + 1}` })
                  ),
                )}
              </div>
            </section>
          ))}
        </div>
      )}
    </section>
  )
}
