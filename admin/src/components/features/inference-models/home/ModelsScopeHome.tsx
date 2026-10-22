import { allowedHostingRegions, MODEL_HOSTING_REGIONS, type ModelHostingRegion } from '@nessie/schemas'
import { useCallback, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

import { useIsOrganizationAdmin } from '../../../../facades/auth/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import {
  useDeploymentModelCatalog,
  useSetDeploymentModelEnabled,
  useSetDeploymentModelsEnabled,
  useTestDeploymentModel,
  type DeploymentModelRecord,
} from '../../../../facades/inference-models/hooks'
import { useModelTierSettings } from '../../../../facades/inference-models/model-tiers'
import { useModelCustomerPrices } from '../../../../facades/inference-models/customer-pricing'
import { useCuratedProfiles } from '../../../../facades/inference-profiles/hooks'
import { useOrganizationAdministration } from '../../../../facades/organization/hooks'
import {
  SETTING_KEYS,
  settingFor,
  useScopedSettings,
  useWriteScopedSetting,
} from '../../../../facades/settings/hooks'
import { useDebouncedValue } from '../../../../hooks/useDebouncedValue'
import { Notice } from '../../../primitives/Notice'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { ModelAgentsDialog } from '../ModelAgentsDialog'
import { ModelsHome } from './ModelsHome'
import { choicesSummaryOf, ownComputersOf, profilesSummaryOf } from './models-home-read'
import { rowId, type CatalogueRow, type ModelTest, type ModelsHomeData, type ModelsScope } from './models-home-model'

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
  const prices = useModelCustomerPrices(catalog.items)
  const setBulkEnabled = useSetDeploymentModelsEnabled(teamId)
  const setEnabled = useSetDeploymentModelEnabled(teamId)
  const testModel = useTestDeploymentModel()
  const tiers = useModelTierSettings(settingScope, teamId)
  // Profiles are the organisation's and only its owners and admins manage
  // them, so nobody else is shown the row or asked for the list.
  const showsProfiles = useIsOrganizationAdmin() && scope.kind === 'organisation'
  const profiles = useCuratedProfiles(showsProfiles)
  const status = useOrganizationAdministration()
  // The policy's read is refused without the standing, so it is not asked for.
  const policy = useScopedSettings(settingScope, status === 'allowed' ? [SETTING_KEYS.localInferenceEnabled] : [], teamId ?? null)
  const writePolicy = useWriteScopedSetting()
  const policySetting = settingFor(policy.data, SETTING_KEYS.localInferenceEnabled)
  // Where models may be hosted: this scope's list, and at a team the organisation's own, which the team only narrows.
  const hostingOwn = useScopedSettings(settingScope, [SETTING_KEYS.modelHostingRegions], teamId ?? null)
  const hostingAbove = useScopedSettings('organization', teamId ? [SETTING_KEYS.modelHostingRegions] : [])
  const writeHosting = useWriteScopedSetting()
  const hostingSetting = settingFor(hostingOwn.data, SETTING_KEYS.modelHostingRegions)
  const organisationAllowed = teamId
    ? [...allowedHostingRegions(settingFor(hostingAbove.data, SETTING_KEYS.modelHostingRegions)?.value ?? null)]
    : null
  const allowedHere = [...allowedHostingRegions(hostingSetting?.value ?? null)]
  const hostingAllowed = MODEL_HOSTING_REGIONS.filter((region) =>
    allowedHere.includes(region) && (organisationAllowed === null || organisationAllowed.includes(region)))
  // A switch-off waits for a confirm: it takes every model hosted there with it.
  const [hostingPending, setHostingPending] = useState<ModelHostingRegion[] | null>(null)
  const writeHostingRegions = (allowed: ModelHostingRegion[]) => {
    setMessage(null)
    writeHosting.mutate(
      {
        key: SETTING_KEYS.modelHostingRegions,
        locked: hostingSetting?.lockedHere ?? false,
        scope: settingScope,
        teamId: teamId ?? null,
        value: allowed,
      },
      {
        onError: (error) => setMessage({ text: formErrorMessage(error, t('hosting.saveFailed')), tone: 'danger' }),
        onSuccess: () => setMessage({ text: t('hosting.saved'), tone: 'success' }),
      },
    )
  }
  const hostingTurningOff = hostingPending
    ? MODEL_HOSTING_REGIONS.filter((region) => hostingAllowed.includes(region) && !hostingPending.includes(region))
    : []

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
    const pricing = prices.data?.models.find((price) =>
      price.provider === record.provider && price.model === record.model)
    return {
      agentCount: record.agentCount,
      blockedByRegion: record.blockedByRegion,
      displayName: record.displayName,
      ...(record.description ? { description: record.description } : {}),
      ...(pricing
        ? { pricing }
        : { pricingState: prices.isLoading ? 'loading' as const : 'unavailable' as const }),
      enabled: record.enabled,
      hostingRegion: record.hostingRegion,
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
    ...(prices.data ? { paymentCollectionEnabled: prices.data.paymentCollectionEnabled } : {}),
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
    hosting: {
      allowed: hostingAllowed,
      canEdit: hostingOwn.data !== undefined && (hostingSetting?.canEdit ?? true) && !writeHosting.isPending,
      organisationAllowed,
    },
    ownComputers,
    ...(showsProfiles ? { profiles: profilesSummaryOf(profiles.data, profiles.isLoading) } : {}),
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
        onHostingChange={(allowed) => {
          if (allowed.length < hostingAllowed.length) setHostingPending(allowed)
          else writeHostingRegions(allowed)
        }}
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
        body={<p>{t('hosting.confirmBody', { region: hostingTurningOff.map((region) => t(`regions.${region}`)).join(', ') })}</p>}
        confirmLabel={t('hosting.confirm')}
        destructive
        onCancel={() => setHostingPending(null)}
        onConfirm={() => {
          if (hostingPending) writeHostingRegions(hostingPending)
          setHostingPending(null)
        }}
        open={hostingPending !== null}
        pending={writeHosting.isPending}
        title={t('hosting.confirmTitle', { region: hostingTurningOff.map((region) => t(`regions.${region}`)).join(', ') })}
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
