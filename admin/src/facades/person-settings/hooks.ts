import { useQueryClient } from '@tanstack/react-query'
import {
  FORM_OF_ADDRESS_SETTING_KEY,
  PERSON_COLOUR_SETTING_KEY,
  parseFormOfAddress,
  parsePersonColour,
  type PersonColour,
} from '@nessie/schemas'

import { useMutation } from '../../providers/useContentMutation'
import { settingFor, useScopedSettings, useWriteScopedSetting } from '../settings/hooks'
import { taskKeys } from '../tasks/keys'
import { teamCalendarKeys } from '../team-calendar/keys'

const KEYS = [PERSON_COLOUR_SETTING_KEY, FORM_OF_ADDRESS_SETTING_KEY] as const

/**
 * The signed-in person's own colour and what agents call them: personal-only
 * settings, read at their own level (docs/standards/person-settings.md).
 * Null is "none chosen".
 */
export const usePersonSettings = () => {
  const settings = useScopedSettings('user', KEYS)
  return {
    isLoading: settings.isLoading,
    isError: settings.isError,
    refetch: settings.refetch,
    colour: parsePersonColour(settingFor(settings.data, PERSON_COLOUR_SETTING_KEY)?.value),
    formOfAddress: parseFormOfAddress(settingFor(settings.data, FORM_OF_ADDRESS_SETTING_KEY)?.value),
  }
}

/** Choose a colour from the palette, or clear it (null). Saves when pressed. */
export const useSetPersonColour = () => {
  const write = useWriteScopedSetting()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (colour: PersonColour | null) => write.mutateAsync({
      key: PERSON_COLOUR_SETTING_KEY, scope: 'user', value: colour, locked: false,
    }),
    // The team's week and the assignee list (Lists) draw each person in their colour.
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: teamCalendarKeys.all })
      void queryClient.invalidateQueries({ queryKey: taskKeys.assignees })
    },
  })
}

/** Set what agents call the person, or clear it (null). The text is trimmed, nothing more. */
export const useSetFormOfAddress = () => {
  const write = useWriteScopedSetting()
  return useMutation({
    mutationFn: (formOfAddress: string | null) => write.mutateAsync({
      key: FORM_OF_ADDRESS_SETTING_KEY, scope: 'user', value: formOfAddress?.trim() || null, locked: false,
    }),
  })
}
