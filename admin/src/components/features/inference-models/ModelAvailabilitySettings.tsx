import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'

import { DeploymentModelsTable, pairId } from './DeploymentModelsTable'
import { CuratedProfiles } from './CuratedProfiles'
import { ModelAgentsDialog } from './ModelAgentsDialog'
import { FormError, FormSuccess } from '../../shared/FormActions'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { Input } from '../../shared/FormControls'
import { ListToolbar } from '../../shared/ListToolbar'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { SettingsPanel, type SettingsTabHostProps } from '../../shared/SettingsPanel'
import { LocalInferenceEnablement } from '../local-inference/LocalInferenceEnablement'
import { ModelTiersSettings } from '../model-tiers/ModelTiersSettings'
import { useDebouncedValue } from '../../../hooks/useDebouncedValue'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useOrganizationAdministration } from '../../../facades/organization/hooks'
import {
  useDeploymentModelCatalog,
  useSetDeploymentModelsEnabled,
  useSetDeploymentModelEnabled,
  useSetDeploymentModelRequestShape,
  useTestDeploymentModel,
  type DeploymentModelRecord,
  type ModelRequestShape,
} from '../../../facades/inference-models/hooks'

type TestOutcome = { latencyMs: number; message: string; ok: boolean }
type BulkAction = 'disable' | 'enable'

/**
 * The shared organization/team model-availability surface.
 *
 * The list is **Ledger's live catalogue**, not a local table: nothing in Nessie
 * enumerates "the models available in the deployment", so the page reads what
 * Ledger actually offers and folds the organisation's own decisions onto it. A
 * pair nobody has had an opinion about is available — that is the Ledger
 * default — and a catalogue that cannot be read says so instead of rendering a
 * list that may no longer be true.
 *
 * The server supplies the authorized catalogue for the requested scope. In
 * team mode that is already intersected with the organization's enabled set,
 * so this shared view never learns about an org-disabled pair. Switching a
 * pair off is real rather than decorative: the Agent Designer's picker stops
 * offering it and every agent write path refuses a move onto it. Agents already
 * pinned to it keep running, which is why each row states the affected count.
 *
 * Your AI plans are deliberately out of scope — an organisation
 * owner has no standing to enable, disable or spend a person's own consumer
 * plan (docs/standards/personal-model-subscriptions.md).
 */
type ModelAvailabilitySettingsProps = {
  /** The screen hosting this surface: AI models, with its scope switch. */
  host?: SettingsTabHostProps
  /** The team whose narrowing this is; absent at the organisation. */
  teamId?: string
  /**
   * Why Test is not this viewer's, when it is not. A test is a real, billed
   * call and `POST /api/inference/models/test` answers the owner only — at
   * either scope — so a team admin sees the control and who holds it rather
   * than a refusal after pressing it.
   */
  testUnavailableReason?: string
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
const OwnComputersPolicy = ({ teamId }: { teamId?: string }) => {
  const status = useOrganizationAdministration()
  const { t } = useTranslation('settingsConnections')
  if (status !== 'allowed') {
    return (
      <section className="border-y border-[color:var(--sep)] py-4 text-sm text-[color:var(--tx2)]">
        {status === undefined
          ? t('models.ownComputersChecking')
          : status === 'unavailable'
            ? t('models.ownComputersUnavailable')
            : t('models.ownComputersAdminOnly')}
      </section>
    )
  }
  return (
    <>
      <LocalInferenceEnablement scope={teamId ? 'team' : 'organization'} teamId={teamId ?? null} />
      <section className="border-b border-[color:var(--sep)] pb-4 text-sm text-[color:var(--tx2)]">
        {t('models.ownComputersChoose')}{' '}
        <Link className="underline" to="/admin/people">{t('models.memberDetails')}</Link>
        {teamId ? '.' : t('models.ownComputersTeam')}
      </section>
    </>
  )
}

export const ModelAvailabilitySettings = ({
  host,
  teamId,
  testUnavailableReason,
}: ModelAvailabilitySettingsProps) => {
  const { t } = useTranslation('settingsConnections')
  // A toggle or a test that failed silently would leave an owner believing the
  // deployment was in a state it is not — the one outcome this page must never
  // produce.
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionMessage, setActionMessage] = useState<string | null>(null)
  const [bulkAction, setBulkAction] = useState<BulkAction | null>(null)
  const [pendingPair, setPendingPair] = useState<string | null>(null)
  const [shapePendingPair, setShapePendingPair] = useState<string | null>(null)
  const [testingPair, setTestingPair] = useState<string | null>(null)
  const [testResults, setTestResults] = useState<Record<string, TestOutcome>>({})
  // The row whose agents are open. A dialog over the page, not an address: it
  // answers "who still runs on this?" in place, and each agent opens its page.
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

  const catalog = useDeploymentModelCatalog(true, filters, teamId)
  const setBulkEnabled = useSetDeploymentModelsEnabled(teamId)
  const setEnabled = useSetDeploymentModelEnabled(teamId)
  const setRequestShape = useSetDeploymentModelRequestShape()
  const testModel = useTestDeploymentModel()

  const catalogError = catalog.query.isError
    ? formErrorMessage(catalog.query.error, t('models.catalogueFailed'))
    : null

  const setFilter = useCallback((key: 'model' | 'modelProvider', value: string) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      if (value) next.set(key, value)
      else next.delete(key)
      // A cursor belongs to the old result set. Filtering always starts from
      // the first page, while retaining the person's chosen page size.
      next.delete('cursor')
      next.delete('direction')
      next.delete('page')
      return next
    }, { replace: true })
  }, [setSearchParams])

  const onToggle = (model: DeploymentModelRecord, enabled: boolean) => {
    setActionError(null)
    setActionMessage(null)
    setPendingPair(pairId(model))
    setEnabled.mutate(
      { enabled, model: model.model, provider: model.provider },
      {
        onError: (error) =>
          setActionError(
            formErrorMessage(error, t('models.changeFailed')),
          ),
        onSettled: () => setPendingPair(null),
      },
    )
  }

  const onRequestShapeChange = (model: DeploymentModelRecord, requestShape: ModelRequestShape) => {
    setActionError(null)
    setActionMessage(null)
    setShapePendingPair(pairId(model))
    setRequestShape.mutate(
      { model: model.model, provider: model.provider, requestShape },
      {
        onError: (error) =>
          setActionError(formErrorMessage(error, t('models.requestShapeFailed'))),
        onSettled: () => setShapePendingPair(null),
      },
    )
  }

  const onTest = (model: DeploymentModelRecord) => {
    const id = pairId(model)
    setActionError(null)
    setTestingPair(id)
    testModel.mutate(
      { model: model.model, provider: model.provider },
      {
        onError: (error) =>
          setActionError(
            formErrorMessage(error, t('models.testFailed')),
          ),
        onSettled: () => setTestingPair(null),
        onSuccess: (result) =>
          setTestResults((current) => ({
            ...current,
            [id]: {
              latencyMs: result.latencyMs,
              message: result.ok
                ? result.reply ?? t('models.answered')
                : result.failure?.message ?? t('models.providerNoReason'),
              ok: result.ok,
            },
          })),
      },
    )
  }

  const onBulkConfirm = () => {
    if (!bulkAction) return
    const enabled = bulkAction === 'enable'
    setActionError(null)
    setActionMessage(null)
    setBulkEnabled.mutate(
      { ...filters, enabled },
      {
        onError: (error) => {
          setBulkAction(null)
          setActionError(
            formErrorMessage(error, t('models.bulkChangeFailed')),
          )
        },
        onSuccess: (result) => {
          setBulkAction(null)
          setActionMessage(
            t(enabled ? 'models.bulkEnabled' : 'models.bulkDisabled', { count: result.updatedCount }),
          )
        },
      },
    )
  }

  const filtersActive = Boolean(filters.model || filters.provider)
  const filtersSettled = modelFilter === debouncedModelFilter
    && providerFilter === debouncedProviderFilter
  const matchingCount = catalog.total
  const matchingLabel = !filtersSettled
    ? t('models.filtering')
    : matchingCount === undefined
      ? undefined
      : t('models.matchingModels', { count: matchingCount })

  return (
    <SettingsPanel
      eyebrow={t('models.organisation')}
      host={host}
      footer={
        <PaginationFooter
          canNext={catalog.canNext}
          canPrevious={catalog.canPrevious}
          label={catalog.label}
          onPageChange={catalog.onPageChange}
          onPageSizeChange={catalog.onPageSizeChange}
          page={catalog.page}
          pageCount={catalog.pageCount}
          pageSize={catalog.pageSize}
        />
      }
      title={t('models.title')}
    >
      <div className="grid gap-3">
        <FormError>{actionError}</FormError>
        <FormError>{catalogError}</FormError>
        <FormSuccess>{actionMessage}</FormSuccess>

        {/* The policy for the scope as a whole comes first, so the toolbar
            below sits directly on the catalogue it filters. */}
        <OwnComputersPolicy {...(teamId ? { teamId } : {})} />

        {/* What people are offered by name, chosen from the catalogue on this page. */}
        <ModelTiersSettings {...(teamId ? { teamId } : {})} />

        {!teamId && !testUnavailableReason ? <CuratedProfiles models={catalog.items} /> : null}

        <ListToolbar
          count={matchingLabel}
          search={{
            label: t('models.filterName'),
            onChange: (value) => setFilter('model', value),
            placeholder: t('models.nameContains'),
            value: modelFilter,
          }}
        >
          <div className="w-full max-w-xs">
            <Input
              aria-label={t('models.filterProvider')}
              onChange={(event) => setFilter('modelProvider', event.target.value)}
              placeholder={t('models.providerContains')}
              type="search"
              value={providerFilter}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              disabled={!filtersSettled || !matchingCount || setBulkEnabled.isPending}
              onClick={() => setBulkAction('enable')}
              type="button"
            >
              {t('models.enableAll')}
            </button>
            <button
              className="admin-button admin-button-danger admin-button-compact"
              disabled={!filtersSettled || !matchingCount || setBulkEnabled.isPending}
              onClick={() => setBulkAction('disable')}
              type="button"
            >
              {t('models.disableAll')}
            </button>
          </div>
        </ListToolbar>

        {testUnavailableReason ? (
          <p className="text-xs text-[color:var(--tx3)]">{testUnavailableReason}</p>
        ) : null}

        <DeploymentModelsTable
          emptyMessage={
            filtersActive
              ? t('models.noMatches')
              : t('models.noChatModels')
          }
          isLoading={catalog.query.isLoading}
          models={catalog.items}
          // The wire shape is the organisation's decision; a team reads it.
          {...(teamId ? {} : { onRequestShapeChange })}
          onShowAgents={setAgentsOf}
          onTest={onTest}
          onToggle={onToggle}
          pendingPair={pendingPair}
          shapePendingPair={shapePendingPair}
          {...(testUnavailableReason ? { testUnavailableReason } : {})}
          testingPair={testingPair}
          testResults={testResults}
          togglePending={setEnabled.isPending}
        />
      </div>
      <ConfirmDialog
        body={
          <p>
            {t('models.bulkDialogBody', { count: matchingCount ?? 0 })}
          </p>
        }
        confirmLabel={t(bulkAction === 'disable' ? 'models.disableAll' : 'models.enableAll')}
        destructive={bulkAction === 'disable'}
        onCancel={() => setBulkAction(null)}
        onConfirm={onBulkConfirm}
        open={bulkAction !== null}
        pending={setBulkEnabled.isPending}
        title={t(bulkAction === 'disable' ? 'models.disableTitle' : 'models.enableTitle')}
      />
      <ModelAgentsDialog model={agentsOf} onClose={() => setAgentsOf(null)} teamId={teamId ?? null} />
    </SettingsPanel>
  )
}
