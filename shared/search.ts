import type { Asset } from './model.ts'

export function searchText(value: string) {
  return value.normalize().toLowerCase()
}

export function libraryText(asset: Asset) {
  return searchText([asset.name, asset.folder, ...(asset.tags ?? [])].join(' '))
}
