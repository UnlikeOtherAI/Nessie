import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { inferenceProfileKeys } from './keys'

export type CuratedProfile = {
  id: string
  label: string
  enabled: boolean
  mode: string
  lifecycleStatus: 'draft' | 'approved' | 'deprecated'
  guidance?: string
  limitations?: string
  intendedUses?: string
  latencyExpectation?: string
  dataHandling?: string
  currentRevisionId?: string
  routeGraph: { stages: Array<{ id: string; provider: string; model: string; role: string }> }
}

export type ProfileDraft = {
  label: string
  enabled: boolean
  guidance: string
  limitations: string
  intendedUses: string
  latencyExpectation: string
  dataHandling: string
  provider: string
  model: string
}

const bodyFor = (draft: ProfileDraft, profile?: CuratedProfile) => ({
  dataHandling: draft.dataHandling.trim(),
  enabled: draft.enabled,
  guidance: draft.guidance.trim(),
  intendedUses: draft.intendedUses.trim(),
  label: draft.label.trim(),
  latencyExpectation: draft.latencyExpectation.trim(),
  limitations: draft.limitations.trim(),
  ...(!profile ? { exposure: 'standard', mode: 'single', streamPolicy: 'primary-only' } : {}),
  ...(!profile || (profile.mode === 'single' && profile.routeGraph.stages.length === 1)
    ? {
        routeGraph: {
          stages: [
            {
              ...(profile?.routeGraph.stages[0] ?? { id: 'answer', role: 'executor' }),
              model: draft.model,
              provider: draft.provider,
              userVisible: true,
            },
          ],
        },
      }
    : {}),
})

export const useCuratedProfiles = (enabled: boolean) =>
  useApiQuery<CuratedProfile[]>({
    enabled,
    path: '/api/v1/inference/routing-profiles',
    queryKey: inferenceProfileKeys.all,
  })

export const useSaveCuratedProfile = () =>
  useApiMutation<CuratedProfile, { profile?: CuratedProfile; draft: ProfileDraft }>({
    waitForInvalidation: true,
    invalidate: [inferenceProfileKeys.all],
    mutationFn: (api, { profile, draft }) =>
      profile
        ? api.patch<CuratedProfile>(`/api/v1/inference/routing-profiles/${profile.id}`, bodyFor(draft, profile))
        : api.post<CuratedProfile>('/api/v1/inference/routing-profiles', bodyFor(draft)),
  })
