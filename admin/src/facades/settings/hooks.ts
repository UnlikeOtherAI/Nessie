import {
  AGENT_AVATAR_STYLE_SETTING_KEY,
  AGENT_PAIRING_SETTING_KEY,
  BROWSER_HOMEPAGE_SETTING_KEY,
  LOCAL_INFERENCE_ENABLED_SETTING_KEY,
} from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { scopedSettingKeys } from './keys'

export type SettingScope = 'organization' | 'team' | 'user'

export type ResolvedSetting<T = unknown> = {
  key: string
  value: T | null
  setAtScope: SettingScope | null
  lockedAtScope: SettingScope | null
  canEdit: boolean
  lockedHere: boolean
}

export const SETTING_KEYS = {
  agentAvatarStyle: AGENT_AVATAR_STYLE_SETTING_KEY,
  agentPairing: AGENT_PAIRING_SETTING_KEY,
  browserConnection: 'browser.connection',
  browserHomepage: BROWSER_HOMEPAGE_SETTING_KEY,
  callsProvider: 'calls.provider',
  localInferenceEnabled: LOCAL_INFERENCE_ENABLED_SETTING_KEY,
} as const

export const useScopedSettings = (
  scope: SettingScope,
  keys: readonly string[],
  teamId: string | null = null,
  userId: string | null = null,
) =>
  useApiQuery<{ settings: ResolvedSetting[] }>({
    enabled: keys.length > 0,
    keepPrevious: true,
    path: withQueryParams('/api/v1/workflows/settings/scoped', {
      keys: keys.join(','),
      scope,
      teamId: teamId ?? undefined,
      userId: userId ?? undefined,
    }),
    queryKey: scopedSettingKeys.listForUser(scope, teamId, keys, userId),
  })

export type WriteScopedSettingInput = {
  key: string
  scope: SettingScope
  teamId?: string | null
  userId?: string | null
  value?: unknown
  locked: boolean
}

export const useWriteScopedSetting = () =>
  useApiMutation<{ settings: ResolvedSetting[] }, WriteScopedSettingInput>({
    invalidate: [scopedSettingKeys.all],
    mutationFn: (apiClient, { key, ...body }) =>
      apiClient.put<{ settings: ResolvedSetting[] }>(`/api/v1/workflows/settings/scoped/${encodeURIComponent(key)}`, body),
  })

export const settingFor = (
  data: { settings: ResolvedSetting[] } | undefined,
  key: string,
): ResolvedSetting | undefined => data?.settings.find((setting) => setting.key === key)
