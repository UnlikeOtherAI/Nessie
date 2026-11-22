import { useEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import i18n from '../../../i18n/i18n'

import type { ResolvedSetting, SettingScope } from '../../../facades/settings/hooks'
import { Notice } from '../../primitives/Notice'
import { SwitchRow } from '../../shared/SwitchRow'

/**
 * A control somebody with more standing could use: still on screen, greyed
 * and inert, with one sentence saying who can change it (the plan's R9, which
 * is this rule extended to every gate). A null reason leaves it as it is.
 * A surface whose sentence is more than words (`AdministratorContact`, which
 * names whom to ask) hands it in as `notice` and gets the same greying.
 *
 * The subtree is made `inert` through a ref rather than a JSX attribute: that
 * is what actually takes it out of tab order and out of the accessibility
 * tree. `pointer-events-none` alone would still let a keyboard user tab into
 * a control they cannot operate, and `aria-disabled` alone only announces it.
 */
export const InertGate = ({ children, notice, reason }: {
  children: ReactNode
  notice?: ReactNode
  reason: string | null
}) => {
  const inertRef = useRef<HTMLDivElement | null>(null)
  const gated = reason !== null || Boolean(notice)
  useEffect(() => {
    if (inertRef.current) inertRef.current.inert = gated
  }, [gated])

  if (!gated) return <>{children}</>

  return (
    <div className="grid gap-3">
      {notice ?? <Notice tone="info">{reason}</Notice>}
      <div aria-disabled="true" className="opacity-60" ref={inertRef}>
        {children}
      </div>
    </div>
  )
}

/** Why a level above makes this one read-only, or null while it may edit. */
export const scopedSettingLockReason = (setting: ResolvedSetting | undefined): string | null => {
  if (!setting || setting.canEdit) return null
  return setting.lockedAtScope
    ? i18n.t('settingsGate.lockedAtScope', {
      ns: 'settings',
      scope: i18n.t(`settingsGate.scopes.${setting.lockedAtScope}`, { ns: 'settings' }),
    })
    : i18n.t('settingsGate.locked', { ns: 'settings' })
}

/**
 * A control whose value an ancestor level has locked.
 *
 * The setting still shows what is in force — hiding it would leave a person
 * wondering where their browser came from — but it is greyed and inert, with
 * one sentence naming the level that decided. Anything else offers an edit the
 * server would refuse.
 */
export const ScopedSettingGate = ({
  children,
  setting,
  notice,
}: {
  children: ReactNode
  setting: ResolvedSetting | undefined
  notice?: ReactNode
}) => {
  useTranslation('settings')
  return <InertGate reason={scopedSettingLockReason(setting)} notice={notice}>{children}</InertGate>
}

/**
 * The switch an editable level uses to stop the levels below it overriding.
 * Absent where there is nothing below: a personal setting locks nobody.
 */
export const ScopedSettingLock = ({
  disabled,
  onChange,
  locked,
  scope,
}: {
  disabled?: boolean
  onChange: (locked: boolean) => void
  locked: boolean
  scope: SettingScope
}) => {
  const { t } = useTranslation('settings')
  if (scope === 'user') return null
  const below = scope === 'organization' ? t('settingsGate.teamsAndPeople') : t('settingsGate.people')
  const scopeName = scope === 'organization' ? t('settingsGate.thisOrganisation') : t('settingsGate.thisTeam')
  return (
    <SwitchRow
      checked={locked}
      description={t('settingsGate.cannotOverride', { below })}
      disabled={disabled}
      label={t('settingsGate.preventOverridesBelow', { scope: scopeName })}
      onChange={onChange}
    />
  )
}
