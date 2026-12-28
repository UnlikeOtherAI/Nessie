import { ApiClientError } from '@nessie/client-core'
import {
  MODEL_LEVEL_ACCESS_ERROR_CODES,
  MODEL_RESIDENCY_ERROR_CODES,
  type ModelResidency,
} from '@nessie/schemas'
import type { UseQueryResult } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useIsOrganizationAdmin, useIsSuperAdmin } from '../../../../facades/auth/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import {
  useModelResidency,
  useModelTierOffers,
  useSaveModelLevelAccess,
  useSaveModelResidency,
  useSaveModelResidencyRequired,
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
import { modelTierName, residencyName } from '../../model-tiers/tier-copy'
import type { AccessChange } from './level-access-model'
import { ownComputersOf, policyReadStatus } from './models-home-read'
import type { LevelsPolicy, ModelsHomeData, ModelsLevel, ModelsReadIssue, ResidencyPolicy } from './models-home-model'

type Message = { text: string; tone: 'danger' | 'success' }

const POLICY_KEYS = [SETTING_KEYS.localInferenceEnabled]

// A failed refresh can still have cached data. Keep those choices out of reach until the read succeeds.
const failedRead = (
  read: Pick<UseQueryResult, 'error' | 'isFetching' | 'refetch'>, fallback: string,
): ModelsReadIssue => read.isFetching ? { state: 'loading' } : {
  message: formErrorMessage(read.error, fallback),
  retry: () => { void read.refetch({ cancelRefetch: false }) },
  state: 'failed',
}

/**
 * Admin › AI models, wired, for the team the person is working in. One
 * residency read carries the organisation's place, its switch, the team's
 * own place and who can choose each level; each change goes through its own
 * write, so an owner or admin changes any of it without leaving the page.
 * Somebody the read refuses is shown what their team is offered instead.
 * Nothing here is a second copy of a decision, and nothing names another team.
 */
export const useModelsPolicy = () => {
  const { t } = useTranslation('aiModels')
  const { t: tiersT } = useTranslation('modelTiers')
  const { t: agentT } = useTranslation('agentPage')
  // The session's team is known at once; its name arrives with the team list.
  const teamId = useAuthSession().me?.context.teamId ?? undefined
  const team = useSessionTeam()
  const canManage = useIsOrganizationAdmin()
  const superUser = useIsSuperAdmin()

  // A choice that failed silently would leave an owner believing work stays
  // somewhere it does not — the one outcome this page must never produce.
  const [message, setMessage] = useState<Message | null>(null)

  // A team's own owner or admin may read its part too, so the read is asked
  // for whenever there is a team; a refusal means "nothing to change here".
  const residencyRead = useModelResidency(teamId ? 'team' : 'organization', teamId, Boolean(teamId) || canManage)
  const reader = (!residencyRead.isError && residencyRead.data === null) || (!teamId && !canManage)
  const offers = useModelTierOffers(undefined, Boolean(teamId) && reader)
  const savePlace = useSaveModelResidency()
  const saveRequired = useSaveModelResidencyRequired()
  const saveAccess = useSaveModelLevelAccess()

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
  const contacts = useAdministratorContacts(reader)

  const settings = residencyRead.data ?? null
  const nameOf = (residency: ModelResidency) => residencyName(residency, tiersT)
  /** A refusal in the page's words: the server's code where it is one this page knows. */
  const refused = (error: unknown, fallback: string, attempted?: ModelResidency): Message => {
    const code = error instanceof ApiClientError ? error.code : undefined
    const organisationPlace = nameOf(settings?.organisation.value ?? 'global')
    const known: Record<string, string> = {
      [MODEL_LEVEL_ACCESS_ERROR_CODES.LAST_LEVEL]: t('levels.access.lastLevel'),
      [MODEL_LEVEL_ACCESS_ERROR_CODES.LOOSER_THAN_ORGANISATION]: t('levels.access.looser', { team: team?.name ?? '' }),
      [MODEL_RESIDENCY_ERROR_CODES.UNAVAILABLE]: t('residency.refusedUnavailable', {
        residency: attempted ? nameOf(attempted) : organisationPlace,
      }),
      SETTING_LOCKED_ABOVE: t('residency.refusedRequired', { residency: organisationPlace, team: team?.name ?? '' }),
    }
    return { text: (code && known[code]) || formErrorMessage(error, fallback), tone: 'danger' }
  }

  const writePlace = (level: ModelsLevel, value: ModelResidency | null) => {
    if (level === 'team' && !teamId) return
    setMessage(null)
    const applies = value ?? settings?.organisation.value ?? 'global'
    savePlace.mutate(level === 'team' && teamId
      ? { scope: 'team', teamId, value }
      : { scope: 'organization', value }, {
      onError: (error) => setMessage(refused(error, t('residency.saveFailed'), applies)),
      onSuccess: () => setMessage({ text: t('residency.saved', { residency: nameOf(applies) }), tone: 'success' }),
    })
  }
  const writeRequired = (required: boolean) => {
    setMessage(null)
    saveRequired.mutate({ required }, {
      onError: (error) => setMessage(refused(error, t('residency.saveFailed'))),
      onSuccess: () => setMessage({ text: t(required ? 'residency.requireSaved' : 'residency.releaseSaved'), tone: 'success' }),
    })
  }
  const writeAccess = (change: AccessChange) => {
    if (change.level === 'team' && !teamId) return
    setMessage(null)
    const level = modelTierName(change.tier, tiersT)
    const access = change.access
      ? t(`levels.access.${change.access === 'no_one' ? 'none' : change.access}`)
      : t('levels.access.follow')
    saveAccess.mutate(change.level === 'team' && teamId
      ? { access: change.access, scope: 'team', teamId, tier: change.tier }
      : { access: change.access, scope: 'organization', tier: change.tier }, {
      onError: (error) => setMessage(refused(error, t('levels.access.saveFailed'))),
      onSuccess: () => setMessage({
        text: change.level === 'team' && team
          ? t('levels.access.savedTeam', { access, level, team: team.name })
          : t('levels.access.saved', { access, level }),
        tone: 'success',
      }),
    })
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

  const residency: ResidencyPolicy | null = reader ? null
    : residencyRead.isError ? failedRead(residencyRead, t('residency.loadFailed'))
      : settings ? { settings, state: 'ready' } : { state: 'loading' }
  const levels: LevelsPolicy | null = !teamId || !reader ? null
    : offers.isError ? failedRead(offers, agentT('errors.levelsLoadFailed'))
      : offers.data ? {
        offers: offers.data.tiers,
        referenceCredits: offers.data.referenceCredits,
        residency: offers.data.residency,
        residencySource: offers.data.residencySource,
        state: 'ready',
        surchargePercent: offers.data.surchargePercent,
      } : { state: 'loading' }
  const data: ModelsHomeData = {
    canManage,
    contacts,
    levels,
    ownComputers: { organisation: organisationOwn, team: teamOwn },
    residency,
    superUser,
    team,
  }

  return {
    data,
    message,
    saving: savePlace.isPending || saveRequired.isPending || saveAccess.isPending || writePolicy.isPending,
    onAccessChange: writeAccess,
    onRetryPolicy: (level: ModelsLevel) => {
      if (status !== 'allowed') void access.refetch()
      else void (level === 'team' ? teamPolicy : organisationPolicy).refetch()
    },
    onOwnComputersChange: (level: ModelsLevel, enabled: boolean) => writeOwnComputers(level, enabled, lockedForTeams),
    onOwnComputersLockChange: (locked: boolean) => writeOwnComputers('organisation', organisationEnabled, locked),
    onPlaceChange: writePlace,
    onRequireChange: writeRequired,
  }
}
