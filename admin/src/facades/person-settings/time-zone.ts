import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { TIME_ZONE_SETTING_KEY, timeZoneInForce, type ResolvedTimeZone } from '@nessie/schemas'

import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { detectedTimeZone } from '../../lib/time-zones'
import { settingFor, useScopedSettings, useWriteScopedSetting, type SettingScope } from '../settings/hooks'
import { scopedSettingKeys } from '../settings/keys'
import { teamCalendarKeys } from '../team-calendar/keys'

const KEYS = [TIME_ZONE_SETTING_KEY] as const

/**
 * The zone the signed-in person keeps (docs/standards/person-settings.md →
 * "Time zone"): their own, else the working team's default, else the
 * organisation's, else UTC. `setAtScope` says which level answered.
 */
export const useTimeZone = (): ResolvedTimeZone & { isLoaded: boolean; isError: boolean } => {
  const { me } = useAuthSession()
  const settings = useScopedSettings('user', KEYS, me?.context.teamId ?? null)
  const setting = settingFor(settings.data, TIME_ZONE_SETTING_KEY)
  return {
    ...timeZoneInForce({ value: setting?.value ?? null, setAtScope: setting?.setAtScope ?? null }),
    isLoaded: settings.isSuccess,
    isError: settings.isError,
  }
}

/**
 * Save the person's own zone: one they chose, or this device's, which then
 * follows the device (`followsDevice`). The team's week draws their hours in
 * it, so it is read again.
 */
export const useSetTimeZone = () => {
  const write = useWriteScopedSetting()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (next: { timeZone: string; followsDevice: boolean }) => write.mutateAsync({
      key: TIME_ZONE_SETTING_KEY, scope: 'user', locked: false,
      value: next.followsDevice ? { timeZone: next.timeZone, followsDevice: true } : { timeZone: next.timeZone },
    }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: teamCalendarKeys.all }) },
  })
}

/** The default an organisation or a team keeps for people with none, and for work nobody is in. */
export const useDefaultTimeZone = (scope: Exclude<SettingScope, 'user'>, teamId: string | null) => {
  const settings = useScopedSettings(scope, KEYS, scope === 'team' ? teamId : null)
  const setting = settingFor(settings.data, TIME_ZONE_SETTING_KEY)
  const own = setting?.setAtScope === scope ? timeZoneInForce({ value: setting.value, setAtScope: scope }) : null
  return { isLoaded: settings.isSuccess, isError: settings.isError, timeZone: own?.timeZone ?? null }
}

/** Set (or with null clear) an organisation's or a team's default zone. */
export const useSetDefaultTimeZone = () => {
  const write = useWriteScopedSetting()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (next: { scope: Exclude<SettingScope, 'user'>; teamId: string | null; timeZone: string | null }) =>
      write.mutateAsync({
        key: TIME_ZONE_SETTING_KEY, scope: next.scope, locked: false,
        ...(next.scope === 'team' && next.teamId ? { teamId: next.teamId } : {}),
        value: next.timeZone ? { timeZone: next.timeZone } : null,
      }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: teamCalendarKeys.all }) },
  })
}

/**
 * Keeps the person's time zone without asking (docs/standards/person-settings.md
 * → "Time zone"): a person with no zone of their own gets this device's, and a
 * zone that follows the device moves when the device does. A zone the person
 * chose is never changed here. Nothing is said: the zone shows in Settings ›
 * Profile, where they can choose another.
 */
export const useDeviceTimeZone = (): void => {
  const zone = useTimeZone()
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const { mutate: save } = useMutation({
    mutationFn: (timeZone: string) => apiClient.put(`/api/v1/workflows/settings/scoped/${encodeURIComponent(TIME_ZONE_SETTING_KEY)}`,
      { scope: 'user', locked: false, value: { timeZone, followsDevice: true } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: scopedSettingKeys.all })
      void queryClient.invalidateQueries({ queryKey: teamCalendarKeys.all })
    },
    // Nobody asked for this write, so a refusal is not shown: the zone is
    // tried again when the device's zone next changes or the app next opens.
    onError: () => undefined,
  })
  // One write per zone this device reports in a session, so a refused save is not retried in a loop.
  const tried = useRef<string | null>(null)
  const device = detectedTimeZone()
  const due = zone.isLoaded && device !== null && tried.current !== device
    && (zone.setAtScope !== 'user' || (zone.followsDevice && zone.timeZone !== device))
  useEffect(() => {
    if (!due || !device) return
    tried.current = device
    save(device)
  }, [device, due, save])
}
