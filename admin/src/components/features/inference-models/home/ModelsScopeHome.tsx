import { useCallback, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

import { formErrorMessage } from '../../../../facades/forms/form-errors'
import {
  useDeploymentModelCatalog,
  useSetDeploymentModelEnabled,
  useSetDeploymentModelsEnabled,
  useTestDeploymentModel,
  type DeploymentModelRecord,
} from '../../../../facades/inference-models/hooks'
import { useModelTierSettings, type ModelTiersSettings } from '../../../../facades/inference-models/model-tiers'
import { useCuratedProfiles, type CuratedProfile } from '../../../../facades/inference-profiles/hooks'
import { useOrganizationAdministration, type OrganizationAdministrationStatus } from '../../../../facades/organization/hooks'
import {
  SETTING_KEYS,
  settingFor,
  useScopedSettings,
  useWriteScopedSetting,
  type ResolvedSetting,
} from '../../../../facades/settings/hooks'
import { useDebouncedValue } from '../../../../hooks/useDebouncedValue'
import { Notice } from '../../../primitives/Notice'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { localInferenceEnablementState } from '../../local-inference/local-inference-enablement-state'
import { tierName } from '../../model-tiers/tier-copy'
import { ModelAgentsDialog } from '../ModelAgentsDialog'
import { ModelsHome } from './ModelsHome'
import {
  rowId,
  type CatalogueRow,
  type ChoicesSource,
  type ChoicesSummary,
  type ModelTest,
  type ModelsHomeData,
  type ModelsScope,
  type OwnComputersPolicy,
  type ProfilesSummary,
} from './models-home-model'

type ModelsScopeHomeProps = {
  scope: ModelsScope
  /** The Organisation pages' scope switch, already resolved for this viewer. */
  scopeStrip: ReactNode
  /** The `?scope=` value the address names, for the pages this screen opens. */
  scopeValue: string
  /**
   * Why Test is not this viewer's, when it is not. A test is a real, billed
   * call and `POST /api/inference/models/test` answers the owner only — at
   * either scope — so a team admin sees the control and who holds it rather
   * than a refusal after pressing it.
   */
  testUnavailableReason?: string
}

type Message = { text: string; tone: 'danger' | 'success' }

const sourceOf = (scope: ModelTiersSettings['resolved']['setAtScope']): ChoicesSource =>
  scope === 'installation' ? 'installation' : scope === 'team' ? 'team' : 'organisation'

/** The Simple choices row, from the same read its page edits. */
export const choicesSummaryOf = (
  settings: ModelTiersSettings | undefined,
  loading: boolean,
  t: (key: string) => string,
): ChoicesSummary => {
  if (!settings) return loading ? { kind: 'loading' } : { kind: 'none' }
  const value = settings.resolved.value
  if (!value || value.tiers.length === 0) return { kind: 'none' }
  return {
    kind: value.enabled ? 'only' : 'any',
    locked: settings.resolved.lockedAtScope !== null,
    names: [...value.tiers].sort((left, right) => left.level - right.level).map((tier) => tierName(tier, t)),
    source: sourceOf(settings.resolved.setAtScope),
  }
}

/** The Model profiles row: what people can pick, what waits for approval, what is hidden. */
export const profilesSummaryOf = (profiles: CuratedProfile[] | undefined, loading: boolean): ProfilesSummary => {
  if (!profiles) return loading ? { loading: true } : { hidden: 0, offered: 0, waiting: 0 }
  return {
    hidden: profiles.filter((profile) => profile.lifecycleStatus === 'approved' && !profile.enabled).length,
    offered: profiles.filter((profile) => profile.lifecycleStatus === 'approved' && profile.enabled).length,
    waiting: profiles.filter((profile) => profile.lifecycleStatus === 'draft').length,
  }
}

/**
 * AI on people's own computers, at the scope on screen. Reading or writing it
 * needs the organisation-administration standing (the API's check for this
 * administrator-authored key): the sign-in provider's capability on a bound
 * organisation, the local owner or admin role on an unbound install. Owner or
 * admin alone is not it on a bound organisation — so the control is shown to
 * that standing, read from the server's one answer, and anybody else is told
 * who holds it.
 */
export const ownComputersOf = (
  status: OrganizationAdministrationStatus | undefined,
  setting: ResolvedSetting | undefined,
): OwnComputersPolicy => {
  if (status !== 'allowed') {
    return { standing: status === undefined ? 'checking' : status === 'unavailable' ? 'unavailable' : 'forbidden' }
  }
  const state = localInferenceEnablementState(setting)
  return {
    canEdit: state.canEdit,
    enabled: state.enabled,
    lockedForTeams: state.lockedHere,
    setAt: state.setAtScope === 'organization' ? 'organisation' : state.setAtScope === 'team' ? 'team' : null,
    standing: 'allowed',
  }
}

/**
 * Admin › AI models at one scope, wired: the catalogue is Ledger's live list
 * with the scope's decisions folded on, read and written through the shared
 * facades; the three settings rows read the same facades their pages edit.
 * Nothing here is a second copy of a decision.
 */
export const ModelsScopeHome = ({ scope, scopeStrip, scopeValue, testUnavailableReason }: ModelsScopeHomeProps) => {
  const { t } = useTranslation('aiModels')
  const { t: tiersT } = useTranslation('modelTiers')
  const teamId = scope.kind === 'team' ? scope.teamId : undefined
  const settingScope = teamId ? 'team' : 'organization'

  // A toggle or a test that failed silently would leave an owner believing the
  // deployment was in a state it is not — the one outcome this page must never produce.
  const [message, setMessage] = useState<Message | null>(null)
  const [bulkAction, setBulkAction] = useState<boolean | null>(null)
  const [tests, setTests] = useState<Record<string, ModelTest>>({})
  const [agentsOf, setAgentsOf] = useState<DeploymentModelRecord | null>(null)

  const [searchParams, setSearchParams] = useSearchParams()
  const modelFilter = searchParams.get('model') ?? ''
  // `modelProvider`, not `provider`: a filter is state that stays in the
  // address, and `?provider=` is the one-shot OAuth return Connected accounts
  // consumes. A name is one or the other, never both.
  const providerFilter = searchParams.get('modelProvider') ?? ''
  const debouncedModelFilter = useDebouncedValue(modelFilter, 150)
  const debouncedProviderFilter = useDebouncedValue(providerFilter, 150)
  const filters = {
    model: debouncedModelFilter.trim() || undefined,
    provider: debouncedProviderFilter.trim() || undefined,
  }
  const filtersSettled = modelFilter === debouncedModelFilter && providerFilter === debouncedProviderFilter

  const catalog = useDeploymentModelCatalog(true, filters, teamId)
  const setBulkEnabled = useSetDeploymentModelsEnabled(teamId)
  const setEnabled = useSetDeploymentModelEnabled(teamId)
  const testModel = useTestDeploymentModel()
  const tiers = useModelTierSettings(settingScope, teamId)
  const profiles = useCuratedProfiles(scope.kind === 'organisation')
  const status = useOrganizationAdministration()
  // The policy's read is refused without the standing, so it is not asked for.
  const policy = useScopedSettings(settingScope, status === 'allowed' ? [SETTING_KEYS.localInferenceEnabled] : [], teamId ?? null)
  const writePolicy = useWriteScopedSetting()
  const policySetting = settingFor(policy.data, SETTING_KEYS.localInferenceEnabled)

  const setFilter = useCallback((key: 'model' | 'provider', value: string) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      const param = key === 'provider' ? 'modelProvider' : 'model'
      if (value) next.set(param, value)
      else next.delete(param)
      // A cursor belongs to the old result set. Filtering always starts from
      // the first page, while retaining the person's chosen page size.
      next.delete('cursor')
      next.delete('direction')
      next.delete('page')
      return next
    }, { replace: true })
  }, [setSearchParams])

  const records = new Map(catalog.items.map((record) => [rowId(record), record]))
  const rows: CatalogueRow[] = catalog.items.map((record) => {
    const test = tests[rowId(record)]
    return {
      agentCount: record.agentCount,
      displayName: record.displayName,
      enabled: record.enabled,
      model: record.model,
      provider: record.provider,
      providerDisplayName: record.providerDisplayName,
      ...(test ? { test } : {}),
    }
  })

  const onToggle = (row: CatalogueRow, enabled: boolean) => {
    setMessage(null)
    setEnabled.mutate(
      { enabled, model: row.model, provider: row.provider },
      { onError: (error) => setMessage({ text: formErrorMessage(error, t('models.changeFailed')), tone: 'danger' }) },
    )
  }

  const onTest = (row: CatalogueRow) => {
    const id = rowId(row)
    setMessage(null)
    setTests((current) => ({ ...current, [id]: { kind: 'testing' } }))
    testModel.mutate(
      { model: row.model, provider: row.provider },
      {
        onError: (error) => {
          setTests((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== id)))
          setMessage({ text: formErrorMessage(error, t('models.testFailedToSend')), tone: 'danger' })
        },
        onSuccess: (result) => setTests((current) => ({
          ...current,
          [id]: {
            kind: 'result',
            latencyMs: result.latencyMs,
            message: (result.ok ? result.reply : result.failure?.message) ?? '',
            ok: result.ok,
          },
        })),
      },
    )
  }

  const onBulkConfirm = () => {
    if (bulkAction === null) return
    const enabled = bulkAction
    setMessage(null)
    setBulkEnabled.mutate(
      { ...filters, enabled },
      {
        onError: (error) => {
          setBulkAction(null)
          setMessage({ text: formErrorMessage(error, t('models.bulk.failed')), tone: 'danger' })
        },
        onSuccess: (result) => {
          setBulkAction(null)
          setMessage({
            text: t(enabled ? 'models.bulk.switchedOn' : 'models.bulk.switchedOff', { count: result.updatedCount }),
            tone: 'success',
          })
        },
      },
    )
  }

  const writeOwnComputers = (value: boolean, locked: boolean) => {
    setMessage(null)
    writePolicy.mutate(
      { key: SETTING_KEYS.localInferenceEnabled, locked, scope: settingScope, teamId: teamId ?? null, value },
      {
        onError: (error) => setMessage({ text: formErrorMessage(error, t('rows.ownComputers.saveFailed')), tone: 'danger' }),
        onSuccess: () => setMessage({ text: t('rows.ownComputers.saved'), tone: 'success' }),
      },
    )
  }
  const ownComputers = ownComputersOf(status, policySetting)
  const lockedForTeams = ownComputers.standing === 'allowed' && ownComputers.lockedForTeams
  const ownEnabled = ownComputers.standing === 'allowed' && ownComputers.enabled

  const data: ModelsHomeData = {
    catalogue: {
      canNext: catalog.canNext,
      canPrevious: catalog.canPrevious,
      ...(catalog.query.isError ? { error: formErrorMessage(catalog.query.error, t('models.catalogueFailed')) } : {}),
      label: catalog.label,
      loading: catalog.query.isLoading || !filtersSettled,
      page: catalog.page,
      pageCount: catalog.pageCount,
      pageSize: catalog.pageSize,
      rows,
      total: filtersSettled ? catalog.total : undefined,
    },
    choices: choicesSummaryOf(tiers.data, tiers.isLoading, tiersT),
    filters: { model: modelFilter, provider: providerFilter },
    ownComputers,
    ...(scope.kind === 'organisation' ? { profiles: profilesSummaryOf(profiles.data, profiles.isLoading) } : {}),
    scope,
  }

  return (
    <>
      <ModelsHome
        choicesHref={`/admin/models/choices?scope=${encodeURIComponent(scopeValue)}`}
        data={data}
        notice={message ? (
          <Notice role={message.tone === 'danger' ? 'alert' : 'status'} size="sm" tone={message.tone}>{message.text}</Notice>
        ) : null}
        onBulk={(enabled) => setBulkAction(enabled)}
        onFilterChange={setFilter}
        onOwnComputersChange={(enabled) => writeOwnComputers(enabled, lockedForTeams)}
        onOwnComputersLockChange={(locked) => writeOwnComputers(ownEnabled, locked)}
        onPageChange={catalog.onPageChange}
        onPageSizeChange={catalog.onPageSizeChange}
        onShowAgents={(row) => setAgentsOf(records.get(rowId(row)) ?? null)}
        onTest={onTest}
        onToggle={onToggle}
        profilesHref="/admin/models/profiles"
        scopeStrip={scopeStrip}
        {...(testUnavailableReason ? { testUnavailableReason } : {})}
      />
      <ConfirmDialog
        body={<p>{t('models.bulk.body', { count: catalog.total ?? 0 })}</p>}
        confirmLabel={t(bulkAction === false ? 'models.bulk.off' : 'models.bulk.on')}
        destructive={bulkAction === false}
        onCancel={() => setBulkAction(null)}
        onConfirm={onBulkConfirm}
        open={bulkAction !== null}
        pending={setBulkEnabled.isPending}
        title={t(bulkAction === false ? 'models.bulk.offTitle' : 'models.bulk.onTitle')}
      />
      <ModelAgentsDialog model={agentsOf} onClose={() => setAgentsOf(null)} teamId={teamId ?? null} />
    </>
  )
}
