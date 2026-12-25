import type { CuratedProfile, ProfileDraft } from '../../../../facades/inference-profiles/hooks'

/** Offered: people can pick it. Hidden: saved, but nobody can. Retired: kept for the work that used it. */
export type ProfileStatus = 'hidden' | 'offered' | 'retired'

/** One model profile: a model named for one kind of work, with a note on when to use it. */
export type ProfileRow = {
  dataHandling: string
  displayName: string
  enabled: boolean
  guidance: string
  id: string
  intendedUses: string
  latencyExpectation: string
  limitations: string
  model: string
  /** An older profile that runs several models in turn; its model is not changed here. */
  multiStage: boolean
  name: string
  provider: string
  providerDisplayName: string
  status: ProfileStatus
}

/** A model the editor may choose: switched on at the organisation. */
export type ProfileModelOption = {
  displayName: string
  model: string
  provider: string
  providerDisplayName: string
}

export type ProfileEdit = Omit<ProfileRow, 'displayName' | 'id' | 'multiStage' | 'providerDisplayName' | 'status'>

/** The five starting points offered while fewer than five profiles exist, as `aiModels` keys. */
export const PROFILE_STARTERS = ['discovery', 'planning', 'production', 'visual', 'review'] as const

export const emptyDraft = (starter?: { guidance: string; name: string }): ProfileEdit => ({
  dataHandling: '', enabled: true, guidance: starter?.guidance ?? '', intendedUses: '', latencyExpectation: '',
  limitations: '', model: '', name: starter?.name ?? '', provider: '',
})

export const draftOf = (row: ProfileRow): ProfileEdit => ({
  dataHandling: row.dataHandling, enabled: row.enabled, guidance: row.guidance, intendedUses: row.intendedUses,
  latencyExpectation: row.latencyExpectation, limitations: row.limitations, model: row.model, name: row.name,
  provider: row.provider,
})

/** A stored profile as the table reads it; the model's names come from the catalogue when it lists the pair. */
export const toProfileRow = (profile: CuratedProfile, models: readonly ProfileModelOption[]): ProfileRow => {
  const stage = profile.routeGraph.stages[0]
  const provider = stage?.provider ?? ''
  const model = stage?.model ?? ''
  const option = models.find((candidate) => candidate.provider === provider && candidate.model === model)
  return {
    dataHandling: profile.dataHandling ?? '',
    displayName: option?.displayName ?? model,
    enabled: profile.enabled,
    guidance: profile.guidance ?? '',
    id: profile.id,
    intendedUses: profile.intendedUses ?? '',
    latencyExpectation: profile.latencyExpectation ?? '',
    limitations: profile.limitations ?? '',
    model,
    multiStage: profile.mode !== 'single' || profile.routeGraph.stages.length > 1,
    name: profile.label,
    provider,
    providerDisplayName: option?.providerDisplayName ?? provider,
    // A draft saved before approval was retired is not offered until its next save publishes it.
    status: profile.lifecycleStatus === 'deprecated' ? 'retired'
      : profile.lifecycleStatus === 'approved' && profile.enabled ? 'offered' : 'hidden',
  }
}

export const toDraft = (edit: ProfileEdit): ProfileDraft => ({
  dataHandling: edit.dataHandling,
  enabled: edit.enabled,
  guidance: edit.guidance,
  intendedUses: edit.intendedUses,
  label: edit.name,
  latencyExpectation: edit.latencyExpectation,
  limitations: edit.limitations,
  model: edit.model,
  provider: edit.provider,
})
