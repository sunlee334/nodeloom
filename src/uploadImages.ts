import type { Asset } from '../shared/model'
import { api, msg } from './api'

export async function uploadImages(
  files: File[],
  onUpload: (asset: Asset, index: number) => void,
  active = () => true,
) {
  const errors: string[] = []
  for (const [index, file] of files.entries()) {
    if (!active()) break
    let asset: Asset
    try {
      asset = await api.upload(file)
    } catch (error) {
      errors.push(file.name + ' · ' + msg(error))
      continue
    }
    onUpload(asset, index)
  }
  return errors.join(' · ')
}
