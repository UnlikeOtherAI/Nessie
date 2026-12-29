import { useEffect, useState } from 'react'
import type { AgentAvatarStyle, AgentPortraitRedrawStarted } from '@nessie/schemas'

import {
  usePortraitRedrawSummary,
  useRefreshPortraitRedraw,
  useStartPortraitRedraw,
} from '../../../facades/agent-portraits/hooks'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useSessionTeam } from '../../../facades/projects/hooks'
import {
  SETTING_KEYS,
  settingFor,
  useScopedSettings,
  useWriteScopedSetting,
} from '../../../facades/settings/hooks'
import { useAdministratorContacts } from '../../../facades/users/administrator-contacts'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { scopedSettingLockReason } from '../settings/ScopedSettingGate'
import { PortraitRedrawOffer } from './PortraitRedrawOffer'
import { PortraitStylePanel, type PortraitOrganisation } from './PortraitStylePanel'
import { ownPortraitStyle, portraitStyleInForce } from './portrait-styles'

const KEYS = [SETTING_KEYS.agentAvatarStyle]

/**
 * Appearance › Agent portraits, joined to the cascade.
 *
 * The picker is the working team's level of `agentAvatar.style`; a session
 * with no team has only the organisation's, so the picker is that. An owner
 * or admin working in a team also gets the organisation's level beside it.
 * Every write carries the lock its level already holds, because a write
 * replaces the whole row. After the style changes, what a redraw would do has
 * changed with it, so the offer is read again and brought into view once.
 */
export const useAgentPortraitSettings = () => {
  const canManage = useIsOrganizationAdmin()
  // The session says at once whether there is a team; its name arrives with the team list.
  const teamId = useAuthSession().me?.context.teamId ?? null
  const team = useSessionTeam()
  const contacts = useAdministratorContacts(!canManage)
  const scope = teamId ? 'team' as const : 'organization' as const
  const levelSettings = useScopedSettings(scope, KEYS, teamId)
  const organisationSettings = useScopedSettings('organization', canManage && teamId ? KEYS : [])
  const write = useWriteScopedSetting()
  const refreshRedraw = useRefreshPortraitRedraw()
  const startRedraw = useStartPortraitRedraw()
  const [started, setStarted] = useState<AgentPortraitRedrawStarted | null>(null)
  const [changed, setChanged] = useState(false)
  const redraw = usePortraitRedrawSummary(teamId, { enabled: canManage, polling: started !== null })

  const setting = settingFor(levelSettings.data, SETTING_KEYS.agentAvatarStyle)
  const organisationSetting = settingFor(organisationSettings.data, SETTING_KEYS.agentAvatarStyle)
  const organisation: PortraitOrganisation | null = canManage && teamId && organisationSetting
    ? { locked: organisationSetting.lockedHere, style: ownPortraitStyle(organisationSetting, 'organization') }
    : null

  // The redraw this person started is over once nothing is left to draw.
  const remaining = redraw.data ? redraw.data.free + redraw.data.billed : null
  useEffect(() => {
    if (started && remaining === 0) setStarted(null)
  }, [remaining, started])

  const afterStyleChange = async () => {
    setStarted(null)
    setChanged(true)
    await refreshRedraw()
  }

  const changeLevel = async (style: AgentAvatarStyle | null) => {
    await write.mutateAsync({
      key: SETTING_KEYS.agentAvatarStyle,
      locked: setting?.lockedHere ?? false,
      scope,
      teamId,
      value: style,
    })
    await afterStyleChange()
  }

  const changeOrganisation = async (next: PortraitOrganisation) => {
    await write.mutateAsync({
      key: SETTING_KEYS.agentAvatarStyle,
      locked: next.locked,
      scope: 'organization',
      value: next.style,
    })
    await afterStyleChange()
  }

  const level = levelSettings.data ? {
    lockedHere: setting?.lockedHere ?? false,
    lockReason: scopedSettingLockReason(setting),
    setAt: setting?.setAtScope ?? null,
    style: portraitStyleInForce(setting),
  } : null
  const owner = teamId ? { kind: 'team' as const, name: team?.name ?? null } : { kind: 'organisation' as const }
  const onRedraw = () => startRedraw.mutate(undefined, { onSuccess: setStarted })
  return { canManage, contacts, levelSettings, level, changeLevel, changeOrganisation, organisation, owner,
    changed, startRedraw, onRedraw, started, redraw }
}

export const AgentPortraitsSettings = () => {
  const { canManage, contacts, levelSettings, level, changeLevel, changeOrganisation, organisation, owner,
    changed, startRedraw, onRedraw, started, redraw } = useAgentPortraitSettings()
  return (
    <PortraitStylePanel
      canManage={canManage}
      contacts={contacts}
      failed={levelSettings.isError}
      level={level}
      onLevelChange={changeLevel}
      onOrganisationChange={changeOrganisation}
      onRetry={() => { void levelSettings.refetch() }}
      organisation={organisation}
      owner={owner}
      retrying={levelSettings.isFetching}
      redraw={(
        <PortraitRedrawOffer
          announce={changed}
          failed={startRedraw.isError}
          onRedraw={onRedraw}
          started={started}
          starting={startRedraw.isPending}
          summary={redraw.data ?? null}
        />
      )}
    />
  )
}
