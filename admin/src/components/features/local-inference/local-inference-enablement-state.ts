import type { ResolvedSetting } from '../../../facades/settings/hooks'

/**
 * The policy is deliberately false unless a scoped row says true.  This is
 * the same fail-closed interpretation the API and worker use; the UI must not
 * turn an absent setting into a reassuring green switch.
 */
export const localInferenceEnablementState = (setting: ResolvedSetting | undefined) => {
  const enabled = setting?.value === true
  const setAtScope = setting?.setAtScope ?? null
  return {
    canEdit: setting?.canEdit === true,
    enabled,
    lockedHere: setting?.lockedHere === true,
    setAtScope,
  }
}
