import type { ModelResidency } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useIsOrganizationAdmin } from '../../../../facades/auth/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import {
  useModelResidency, useModelTierOffers, useSaveModelResidency,
} from '../../../../facades/inference-models/tiers'
import { useCurrentOrganization } from '../../../../facades/organization/hooks'
import { useSessionTeam } from '../../../../facades/projects/hooks'
import {
  SETTING_KEYS,
  settingFor,
  useScopedSettings,
  useWriteScopedSetting,
} from '../../../../facades/settings/hooks'
import { useAdministratorContacts } from '../../../../facades/users/administrator-contacts'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { Notice } from '../../../primitives/Notice'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { residencyName } from '../../model-tiers/tier-copy'
import { ModelsHome } from './ModelsHome'
import { ownComputersOf, policyReadStatus } from './models-home-read'
import {
  residencyChoiceOf,
  type LevelsPolicy,
  type ModelsHomeData,
  type ModelsLevel,
  type ResidencyChoice,
  type ResidencyPolicy,
} from './models-home-model'

type Message = { text: string; tone: 'danger' | 'success' }
type PendingChoice = { choice: ResidencyChoice; level: ModelsLevel }
type ResidencyRead = ReturnType<typeof useModelResidency>

const POLICY_KEYS = [SETTING_KEYS.localInferenceEnabled]

/**
 * Admin › AI models, wired, for the team the person is working in. The
 * organisation's choice and the team's narrowing of it are each read and
 * written through their own level of the one route, so an owner or admin
 * changes either without leaving the page; the levels shown are the ones the
 * team's people are offered, which anybody in the team may read. Nothing here
 * is a second copy of a decision, and nothing names another team.
 */
export const ModelsHomeScreen = () => {
  const { t } = useTranslation('aiModels')
  const { t: tiersT } = useTranslation('modelTiers')
  // The session's team is known at once; its name arrives with the team list.
  const hasTeam = Boolean(useAuthSession().me?.context.teamId)
  const team = useSessionTeam()
  const canManage = useIsOrganizationAdmin()
  const contacts = useAdministratorContacts(!canManage)

  // A choice that failed silently would leave an owner believing work stays
  // somewhere it does not — the one outcome this page must never produce.
  const [message, setMessage] = useState<Message | null>(null)
  // A change waits for a confirm: it moves every agent here onto other models.
  const [pending, setPending] = useState<PendingChoice | null>(null)

  // Both reads are the owner's or admin's; nobody else is refused on arrival.
  const organisation = useModelResidency('organization', undefined, canManage)
  const teamResidency = useModelResidency('team', team?.id, canManage)
  const offers = useModelTierOffers(undefined, hasTeam)
  const saveResidency = useSaveModelResidency()

  const access = useCurrentOrganization()
  const accessRead = policyReadStatus(access)
  const status = accessRead === 'allowed' ? access.data?.administration.status ?? 'unavailable' : accessRead
  // The policy's read is refused without the standing, so it is not asked for.
  const policyKeys = canManage && status === 'allowed' ? POLICY_KEYS : []
  const organisationPolicy = useScopedSettings('organization', policyKeys)
  const teamPolicy = useScopedSettings('team', team ? policyKeys : [], team?.id ?? null)
  const writePolicy = useWriteScopedSetting()
  const policyKey = SETTING_KEYS.localInferenceEnabled
  const policyOf = (read: typeof organisationPolicy) => ownComputersOf(
    status === 'allowed' ? policyReadStatus(read) : status,
    settingFor(read.data, policyKey),
  )
  const organisationOwn = policyOf(organisationPolicy)
  const teamOwn = team ? policyOf(teamPolicy) : null

  const settingsAt = (level: ModelsLevel) => (level === 'team' ? teamResidency.data : organisation.data)
  const writeResidency = (level: ModelsLevel, value: ModelResidency | null, locked: boolean) => {
    if (level === 'team' && !team) return
    setMessage(null)
    saveResidency.mutate(
      level === 'team' && team
        ? { scope: 'team', teamId: team.id, value }
        : { locked, scope: 'organization', value },
      {
        onError: (error) => setMessage({ text: formErrorMessage(error, t('residency.saveFailed')), tone: 'danger' }),
        onSuccess: () => setMessage({ text: t('residency.saved'), tone: 'success' }),
      },
    )
  }
  const writeOwnComputers = (level: ModelsLevel, value: boolean, locked: boolean) => {
    if (!canManage || organisationOwn.standing !== 'allowed') return
    if (level === 'organisation' && !organisationOwn.canEdit) return
    if (level === 'team' && (!team || organisationOwn.lockedForTeams || teamOwn?.standing !== 'allowed' || !teamOwn.canEdit)) return
    setMessage(null)
    writePolicy.mutate(
      level === 'team' && team
        ? { key: SETTING_KEYS.localInferenceEnabled, locked: false, scope: 'team', teamId: team.id, value }
        : { key: SETTING_KEYS.localInferenceEnabled, locked, scope: 'organization', teamId: null, value },
      {
        onError: (error) => setMessage({ text: formErrorMessage(error, t('rows.ownComputers.saveFailed')), tone: 'danger' }),
        onSuccess: () => setMessage({ text: t('rows.ownComputers.saved'), tone: 'success' }),
      },
    )
  }
  const lockedForTeams = organisationOwn.standing === 'allowed' && organisationOwn.lockedForTeams
  const organisationEnabled = organisationOwn.standing === 'allowed' && organisationOwn.enabled

  const residencyOf = (read: ResidencyRead): ResidencyPolicy => read.data
    ? { settings: read.data, state: 'ready' }
    : read.isError
      ? { message: formErrorMessage(read.error, t('residency.loadFailed')), state: 'failed' }
      : { state: 'loading' }
  // With no team in the session, the organisation's own levels are the ones
  // there are to show — to the people who may read them, and nobody else.
  const levels: LevelsPolicy | null = hasTeam
    ? offers.data
      ? {
        offers: offers.data.tiers,
        referenceCredits: offers.data.referenceCredits,
        residency: offers.data.residency,
        state: 'ready',
      }
      : offers.isError
        ? { message: formErrorMessage(offers.error, t('residency.loadFailed')), state: 'failed' }
        : { state: 'loading' }
    : !canManage
      ? null
      : organisation.data
        ? {
          offers: organisation.data.ladders[organisation.data.effective],
          referenceCredits: organisation.data.referenceCredits,
          residency: organisation.data.effective,
          state: 'ready',
        }
        : { state: 'loading' }
  const data: ModelsHomeData = {
    canManage,
    contacts,
    levels,
    organisation: canManage ? residencyOf(organisation) : null,
    ownComputers: { organisation: organisationOwn, team: teamOwn },
    team,
    teamResidency: canManage && team ? residencyOf(teamResidency) : null,
  }
  // What a pending choice would put in force, in the words of the dialog.
  const pendingSettings = pending ? settingsAt(pending.level) : undefined
  const pendingResidency = !pending || !pendingSettings ? null
    : pending.choice === 'inherit' ? pendingSettings.organisation?.value ?? pendingSettings.effective : pending.choice

  return (
    <>
      <ModelsHome
        data={data}
        notice={message ? (
          <Notice role={message.tone === 'danger' ? 'alert' : 'status'} size="sm" tone={message.tone}>{message.text}</Notice>
        ) : null}
        onRetryPolicy={(level) => {
          if (status !== 'allowed') void access.refetch()
          else void (level === 'team' ? teamPolicy : organisationPolicy).refetch()
        }}
        onOwnComputersChange={(level, enabled) => writeOwnComputers(level, enabled, lockedForTeams)}
        onOwnComputersLockChange={(locked) => writeOwnComputers('organisation', organisationEnabled, locked)}
        onResidencyChange={(level, choice) => {
          const settings = settingsAt(level)
          if (settings && choice !== residencyChoiceOf(settings)) setPending({ choice, level })
        }}
        onResidencyLockChange={(locked) => {
          if (organisation.data) writeResidency('organisation', organisation.data.own.value, locked)
        }}
      />
      <ConfirmDialog
        body={(
          <p>
            {pending?.level === 'team' && team
              ? t('residency.confirmBodyTeam', { team: team.name })
              : t('residency.confirmBodyOrganisation')}
          </p>
        )}
        confirmLabel={t('residency.confirm')}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          if (pending && pendingSettings) {
            writeResidency(pending.level, pending.choice === 'inherit' ? null : pending.choice, pendingSettings.own.locked)
          }
          setPending(null)
        }}
        open={pending !== null}
        pending={saveResidency.isPending}
        title={t('residency.confirmTitle', { residency: pendingResidency ? residencyName(pendingResidency, tiersT) : '' })}
      />
    </>
  )
}
