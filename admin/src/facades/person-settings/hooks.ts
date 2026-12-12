import {
  FORM_OF_ADDRESS_SETTING_KEY,
  PERSON_COLOUR_SETTING_KEY,
  parseFormOfAddress,
  parsePersonColour,
  type PersonColour,
} from '@nessie/schemas'
import { settingFor, useScopedSettings, useWriteScopedSetting } from '../settings/hooks'
import { useApiMutation } from '../shared/api-hooks'
import { taskKeys } from '../tasks/keys'
import { teamCalendarKeys } from '../team-calendar/keys'

const KEYS = [PERSON_COLOUR_SETTING_KEY, FORM_OF_ADDRESS_SETTING_KEY] as const

export const usePersonSettings = () => {
  const settings = useScopedSettings('user', KEYS)
  return {
    colour: parsePersonColour(settingFor(settings.data, PERSON_COLOUR_SETTING_KEY)?.value),
    formOfAddress: parseFormOfAddress(settingFor(settings.data, FORM_OF_ADDRESS_SETTING_KEY)?.value),
    isError: settings.isError,
    isLoading: settings.isLoading,
    refetch: settings.refetch,
  }
}

export const useSetPersonColour = () => {
  const write = useWriteScopedSetting()
  return useApiMutation<unknown, PersonColour | null>({
    invalidate: [teamCalendarKeys.all, taskKeys.assignees],
    mutationFn: (_api, colour) => write.mutateAsync({ key: PERSON_COLOUR_SETTING_KEY, locked: false, scope: 'user', value: colour }),
  })
}

export const useSetFormOfAddress = () => {
  const write = useWriteScopedSetting()
  return useApiMutation<unknown, string | null>({
    mutationFn: (_api, formOfAddress) =>
      write.mutateAsync({ key: FORM_OF_ADDRESS_SETTING_KEY, locked: false, scope: 'user', value: formOfAddress?.trim() || null }),
  })
}
