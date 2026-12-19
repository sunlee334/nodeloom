import { useRef, useState } from 'react'
import {
  Check,
  Plus,
  Link2,
  Replace,
  Download,
  Search,
  SearchX,
  RotateCcw,
  Maximize2,
  Images,
  Star,
  Upload,
} from 'lucide-react'
import { api, download, usd, msg } from '../api'
import { t } from '../../shared/i18n'
import type { Asset, Data } from '../../shared/model'
import { ImageGrid, smallThumb } from './ImageGrid'
import { useLibrary } from './LibraryGrid'
import { Dialog, type PanelProps } from './Dialogs'
import './library.css'

type Draft = { folder: string; tags: string }

function pickAction(target?: Data) {
  if (!target)
    return {
      Icon: Plus,
      label: t('Canvas에 추가', 'Add to canvas'),
      hint: t(
        '더블클릭하거나 Canvas의 빈 곳에 끌어 놓으면 이미지 노드가 추가됩니다.',
        'Double-click an image or drag it to a blank spot on the canvas to add a node.',
      ),
    }
  if (target.kind !== 'image')
    return {
      Icon: Link2,
      label: t('선택한 노드에 연결', 'Connect to selected node'),
      hint: t(
        '이미지를 더블클릭하면 선택한 노드에 연결됩니다.',
        'Double-click an image to connect it to the selected node.',
      ),
    }
  if (target.assetId)
    return {
      Icon: Replace,
      label: t('이미지 교체', 'Replace image'),
      hint: t(
        '더블클릭하면 선택한 노드의 이미지를 교체합니다.',
        'Double-click to replace the image in the selected node.',
      ),
    }
  return {
    Icon: Check,
    label: t('이미지 지정', 'Set image'),
    hint: t(
      '더블클릭하면 선택한 노드에 이미지를 지정합니다.',
      'Double-click to set the image for the selected node.',
    ),
  }
}

type LibraryProps = {
  paged?: boolean
  assets: Asset[]
  pick: (a: Asset) => void
  files: (list: File[]) => void
  preview: (id: string) => void
  update: (a: Asset) => void
  target?: Data
  toast: (s: string) => void
}
export function Library({
  paged = false,
  assets,
  pick,
  files,
  preview,
  update,
  target,
  toast,
  feedback,
  close,
}: LibraryProps & PanelProps) {
  const [{ search, filter }, setQuery] = useState({ search: '', filter: 'all' })
  const [selected, setSelected] = useState<Asset>()
  const [drafts, setDrafts] = useState(() => new Map<string, Draft>())
  const [saving, setSaving] = useState<string[]>([])
  const searchInput = useRef<HTMLInputElement>(null)
  const filters = {
    all: t('전체', 'All'),
    favorites: t('즐겨찾기', 'Favorites'),
    generated: t('생성 결과', 'Generated'),
    samples: t('예제', 'Samples'),
  }
  const action = pickAction(target)
  const library = useLibrary(assets, paged, search, filter)
  const filtered = !!search || filter !== 'all'
  const count = library.total ?? library.items.length
  const active = selected ? library.items.find((a) => a.id === selected.id) : library.items[0]
  const item = active ?? selected
  const draft = item && (drafts.get(item.id) ?? { folder: item.folder, tags: item.tags.join(', ') })

  function browse(search: string, filter: string) {
    setQuery({ search, filter })
    setSelected(undefined)
  }

  async function save(a: Asset, v: Partial<Asset>) {
    if (saving.includes(a.id)) return false
    setSaving((ids) => [...ids, a.id])
    if (a === active) setSelected(a)
    try {
      const updated = await api.edit(a.id, v)
      library.replace(updated)
      setSelected((previous) => (previous?.id === updated.id ? updated : previous))
      update(updated)
    } catch (e) {
      toast(msg(e))
      return false
    } finally {
      setSaving((ids) => ids.filter((id) => id !== a.id))
    }
    return true
  }

  function editDraft(id: string, next: Draft) {
    setDrafts((previous) => new Map(previous).set(id, next))
  }

  async function saveDraft(asset: Asset, submitted: Draft) {
    const ok = await save(asset, {
      folder: submitted.folder,
      tags: submitted.tags
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean),
    })
    if (!ok) return
    setDrafts((previous) => {
      if (previous.get(asset.id) !== submitted) return previous
      const next = new Map(previous)
      next.delete(asset.id)
      return next
    })
    toast(t('분류 저장 완료', 'Folder and tags saved'))
  }

  return (
    <Dialog
      title={target ? t('레퍼런스 선택', 'Choose a reference') : t('이미지 라이브러리', 'Image library')}
      close={close}
      wide
      feedback={feedback}
    >
      <div className="row library-tools">
        <label className="search">
          <Search />
          <input
            ref={searchInput}
            data-initial-focus
            type="search"
            aria-label={t('라이브러리 검색', 'Search library')}
            placeholder={t('이름, 폴더, 태그 검색', 'Search names, folders, tags')}
            value={search}
            onChange={(e) => browse(e.target.value, filter)}
          />
        </label>
        <label className="solid upload">
          <Upload />
          {t('가져오기', 'Import')}
          <input
            type="file"
            accept="image/*"
            multiple={!target}
            onChange={(e) => files(Array.from(e.target.files || []))}
          />
        </label>
      </div>
      <div className="row tabs library-filters" role="group" aria-label={t('이미지 필터', 'Image filters')}>
        {Object.entries(filters).map(([f, label]) => (
          <button
            key={f}
            className={f === filter ? 'current' : ''}
            aria-pressed={f === filter}
            onClick={() => f !== filter && browse(search, f)}
          >
            {label}
          </button>
        ))}
        <span aria-live="polite">
          {(!paged || library.total != null) &&
            (filtered
              ? t(`검색 결과 ${count}장`, `${count} ${count === 1 ? 'match' : 'matches'}`)
              : t(`이미지 ${count}장`, `${count} ${count === 1 ? 'image' : 'images'}`))}
        </span>
        {filtered && (
          <button
            className="library-reset"
            onClick={() => {
              browse('', 'all')
              searchInput.current?.focus()
            }}
          >
            <RotateCcw />
            {t('초기화', 'Reset filters')}
          </button>
        )}
      </div>
      <div className="library">
        <div className="library-list">
          <ImageGrid
            className="assets"
            key={library.query}
            items={library.items}
            total={library.total}
            onEnd={library.onEnd}
          >
            {(a) => (
              <div key={a.id} className={item?.id === a.id ? 'picked' : ''}>
                <button
                  className="photo"
                  aria-pressed={item?.id === a.id}
                  title={a.name}
                  draggable
                  onDragStart={(e) => {
                    if (paged) update(a)
                    e.dataTransfer.setData('application/nodeloom-asset', a.id)
                    setTimeout(close, 40)
                  }}
                  onClick={() => {
                    if (paged) update(a)
                    setSelected(a)
                  }}
                  onDoubleClick={() => pick(a)}
                >
                  <img draggable={false} src={smallThumb(a)} alt="" decoding="async" />
                  <span>{a.name}</span>
                </button>
                <button
                  className="heart"
                  disabled={saving.includes(a.id)}
                  aria-label={t(`${a.name} 즐겨찾기`, `Favorite ${a.name}`)}
                  aria-pressed={a.favorite}
                  title={t('즐겨찾기', 'Favorite')}
                  onClick={() => save(a, { favorite: !a.favorite })}
                >
                  <Star fill={a.favorite ? 'currentColor' : 'none'} />
                </button>
              </div>
            )}
          </ImageGrid>
          {library.error ? (
            <p role="alert">
              {library.error}
              <button onClick={library.retry}>{t('다시 시도', 'Retry')}</button>
            </p>
          ) : library.loading ? (
            <p role="status">{t('이미지 불러오는 중…', 'Loading images…')}</p>
          ) : !library.items.length ? (
            <div className="library-empty">
              {filtered ? <SearchX /> : <Images />}
              <strong>
                {filtered
                  ? t('검색 결과가 없습니다.', 'No images match your filters.')
                  : t('라이브러리가 비어 있습니다.', 'Your library is empty.')}
              </strong>
              <p>
                {filtered
                  ? t('검색어를 바꾸거나 필터를 초기화하세요.', 'Try another search or reset the filters.')
                  : t(
                      '사진을 가져오거나 Canvas에서 이미지를 생성하세요.',
                      'Import an image or generate one on the canvas.',
                    )}
              </p>
            </div>
          ) : (
            <p>{action.hint}</p>
          )}
        </div>
        {item && draft && (
          <section className="assetbottom" key={item.id} aria-label={t('선택한 이미지', 'Selected image')}>
            <img src={item.thumb} alt={item.name} decoding="async" />
            <strong title={item.name}>{item.name}</strong>
            <div className="row asset-options">
              <span>
                {item.width} × {item.height}
              </span>
              <button
                onClick={() => {
                  if (paged) update(item)
                  preview(item.id)
                }}
              >
                <Maximize2 />
                {t('원본 보기', 'View original')}
              </button>
              <button
                className="icon"
                title={t('다운로드', 'Download')}
                aria-label={t('다운로드', 'Download')}
                onClick={() => download(item.id)}
              >
                <Download />
              </button>
            </div>
            {active ? (
              <button className="solid" onClick={() => pick(active)}>
                <action.Icon />
                {action.label}
              </button>
            ) : (
              <p role="status">
                {t('현재 검색 결과에서 제외된 이미지입니다.', 'This image no longer matches the filters.')}
              </p>
            )}
            {(item.model || item.settings || item.cost != null) && (
              <p>
                {[
                  item.model,
                  item.settings?.ratio,
                  item.settings?.quality,
                  item.settings &&
                    item.settings.count + t('장', item.settings.count === 1 ? ' image' : ' images'),
                  item.cost != null && t('요청 비용 ', 'Request cost ') + usd(item.cost),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
            {item.prompt && <p className="clip-text">{item.prompt}</p>}
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void saveDraft(item, draft)
              }}
            >
              <label>
                {t('폴더', 'Folder')}
                <input
                  name="folder"
                  placeholder={t('폴더 이름', 'Folder name')}
                  value={draft.folder}
                  onChange={(e) => editDraft(item.id, { ...draft, folder: e.target.value })}
                />
              </label>
              <label>
                {t('태그', 'Tags')}
                <input
                  name="tags"
                  placeholder={t('태그, 쉼표로 구분', 'Comma-separated tags')}
                  value={draft.tags}
                  onChange={(e) => editDraft(item.id, { ...draft, tags: e.target.value })}
                />
              </label>
              <button disabled={saving.includes(item.id)}>
                <Check />
                {t('저장', 'Save')}
              </button>
            </form>
          </section>
        )}
      </div>
    </Dialog>
  )
}
