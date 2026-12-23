import type { InfluencerProfile } from '../../shared/model'

export function profileNameTaken(profiles: InfluencerProfile[], name: string, id?: string) {
  const trimmed = name.trim()
  return profiles.some((p) => p.id !== id && p.name === trimmed)
}

export function upsertProfile(profiles: InfluencerProfile[], profile: InfluencerProfile) {
  const index = profiles.findIndex((p) => p.id === profile.id)
  return index < 0 ? [...profiles, profile] : profiles.with(index, profile)
}
