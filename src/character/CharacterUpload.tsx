import { useRef, useState } from 'react'
import { Upload } from 'lucide-react'
import { t } from '../../shared/i18n'
import type { Asset } from '../../shared/model'
import { uploadImages } from '../uploadImages'

type Props = {
  addAssets: (assets: Asset[]) => void
  onUploaded: (assets: Asset[]) => void
}

export function CharacterUpload({ addAssets, onUploaded }: Props) {
  const picker = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function importPhotos(input: HTMLInputElement) {
    const files = Array.from(input.files ?? [])
    if (!files.length || pending) return
    input.value = ''
    setPending(true)
    setError('')
    const uploaded: Asset[] = []
    const error = await uploadImages(
      files,
      (item) => uploaded.push(item),
      () => input.isConnected,
    )
    if (uploaded.length) addAssets(uploaded)
    if (!input.isConnected) return
    if (uploaded.length) onUploaded(uploaded)
    setError(error)
    setPending(false)
  }

  return (
    <div className="character-upload">
      <input
        hidden
        ref={picker}
        type="file"
        accept="image/*"
        multiple
        onChange={(event) => void importPhotos(event.currentTarget)}
      />
      <button type="button" disabled={pending} onClick={() => picker.current?.click()}>
        <Upload size={15} />
        {pending ? t('가져오는 중…', 'Importing…') : t('사진 가져오기', 'Import photos')}
      </button>
      {error && <span role="alert">{error}</span>}
    </div>
  )
}
