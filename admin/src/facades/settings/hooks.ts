import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import {
  AGENT_PAIRING_SETTING_KEY,
  BROWSER_HOMEPAGE_SETTING_KEY,
  LOCAL_INFERENCE_ENABLED_SETTING_KEY,
  MODEL_HOSTING_REGIONS_SETTING_KEY,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { scopedSettingKeys } from './keys'

export type SettingScope = 'organization' | 'team' | 'user'

export type ResolvedSetting<T = unknown> = {
  key: string
  value: T | null
  setAtScope: SettingScope | null
  /** The level that stopped everything below it overriding, or null. */
  lockedAtScope: SettingScope | null
  /** Whether the level being viewed may still change this. */
  canEdit: boolean
  /** Whether the level being viewed currently holds the lock. */
  lockedHere: boolean
}

/** The setting keys the cascade governs today. */
export const SETTING_KEYS = {
  // The look this person's generated agent portraits are drawn in. It is a
  // setting rather than a per-generation option because the Agent Designer
  // draws in it too, in a conversation with no dialog to read.
  agentAvatarStyle: 'agentAvatar.style',
  // Same rule as the home page below: the API resolves this key when it decides
  // whether a pairing may be completed, so both ends read the one constant.
  agentPairing: AGENT_PAIRING_SETTING_KEY,
  browserConnection: 'browser.connection',
  // Not retyped: the API resolves the same key when it opens a session, from
  // the constant in @nessie/schemas, and a home page the admin wrote under a
  // key nothing reads would look saved and change nothing.
  browserHomepage: BROWSER_HOMEPAGE_SETTING_KEY,
  callsProvider: 'calls.provider',
  // This browser-safe contract is the exact key the API recognizes for the
  // registered, administrator-authored local-inference decision.
  localInferenceEnabled: LOCAL_INFERENCE_ENABLED_SETTING_KEY,
  /** The hosting regions whose models a scope allows (Admin › AI models). */
  modelHostingRegions: MODEL_HOSTING_REGIONS_SETTING_KEY,
} as const

export const useScopedSettings = (
  scope: SettingScope,
  keys: readonly string[],
  teamId: string | null = null,
  /**
   * An organisation administrator may resolve the one registered local
   * inference policy for a selected person. The API rejects this selector for
   * every other key, so ordinary user settings retain their self-only read.
   */
  userId: string | null = null,
) => {
  const apiClient = useApiClient()
  const query = new URLSearchParams({ keys: keys.join(','), scope })
  if (teamId) query.set('teamId', teamId)
  if (userId) query.set('userId', userId)
  return useQuery<{ settings: ResolvedSetting[] }>({
    enabled: keys.length > 0,
    // Switching team keeps the previous answer on screen rather than blanking
    // the control mid-read — see docs/navigation/overview.md, "Arriving with
    // content".
    placeholderData: keepPreviousData,
    queryKey: scopedSettingKeys.listForUser(scope, teamId, keys, userId),
    queryFn: () => apiClient.get(`/api/settings/scoped?${query.toString()}`),
  })
}

export type WriteScopedSettingInput = {
  key: string
  scope: SettingScope
  teamId?: string | null
  /** Present only for the registered administrator-authored local inference key. */
  userId?: string | null
  value?: unknown
  locked: boolean
}

export const useWriteScopedSetting = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ key, ...body }: WriteScopedSettingInput) =>
      apiClient.put<{ settings: ResolvedSetting[] }>(
        `/api/settings/scoped/${encodeURIComponent(key)}`,
        body,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: scopedSettingKeys.all })
    },
  })
}

/** Pull one key out of a settings query without re-deriving the default shape. */
export const settingFor = (
  data: { settings: ResolvedSetting[] } | undefined,
  key: string,
): ResolvedSetting | undefined => data?.settings.find((setting) => setting.key === key)
