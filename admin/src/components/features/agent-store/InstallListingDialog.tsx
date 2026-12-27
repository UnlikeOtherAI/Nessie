import { useOpenRoute } from '../../../navigation/useOpenRoute'
import type { AgentInstallPlan, AgentListingDetail } from '@nessie/schemas'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useAgentInstallPlan, useInstallAgentListing } from '../../../facades/agent-store/hooks'
import { useAgentModelOptions } from '../../../facades/agents/hooks'
import { useModelTierOffers } from '../../../facades/inference-models/tiers'
import type { AgentModelOption } from '../../../lib/api-client'
import { useToasts } from '../../../providers/ToastProvider'
import { Checkbox } from '../../primitives/Checkbox'
import { Notice } from '../../primitives/Notice'
import { Switch } from '../../primitives/Switch'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { Input } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { QueryState } from '../../shared/QueryState'
import { AgentVisibilityPicker } from '../agents/AgentVisibilityPicker'
import { AgentModelField } from '../agents/designer/AgentModelField'
import { modelOptionSource } from '../agents/designer/model-options'
import { choosableModelOptions } from '../agents/designer/model-picker-rows'
import { tierOptions } from '../model-tiers/tier-options'
import { useInstallDraft } from './useInstallDraft'
import { agentStoreErrorCode, agentStoreErrorMessage } from './agent-store-errors'
import {
  installBody,
  installGroups,
  toggled,
} from './install-view'

type InstallListingDialogProps = {
  /** Only the full listing has a viewer decision. Cards learn it from the install plan. */
  listing: Pick<AgentListingDetail, 'name' | 'slug' | 'status'> & Partial<Pick<AgentListingDetail, 'viewer'>>
  onClose: () => void | Promise<void>
  open: boolean
}

type InstallFormProps = {
  onClose: () => void | Promise<void>
  options: AgentModelOption[]
  plan: AgentInstallPlan
  slug: string
}

/**
 * The form once the plan and the model list are known. Its state starts from
 * them exactly once, so it mounts only after they have arrived — starting it
 * empty and patching it later would overwrite what a quick person had typed.
 */
const InstallForm = ({ onClose, options, plan, slug }: InstallFormProps) => {
  const { t } = useTranslation('agentStore')
  const { t: commonT } = useTranslation('common')
  const navigate = useOpenRoute()
  const { pushToast } = useToasts()
  const install = useInstallAgentListing(slug)
  const { state, patch, clear, saveError } = useInstallDraft(slug, plan, options)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [nameError, setNameError] = useState<string | undefined>()
  const [modelError, setModelError] = useState(false)
  const groups = installGroups(plan.counts)
  const setInclude = (key: keyof typeof state.include, on: boolean) =>
    patch({ include: { ...state.include, [key]: on } })
  const grantNames = plan.grants.map((grant) => t(`grant.${grant}`))

  const submit = () => {
    const missingName = state.name.trim().length === 0
    const missingModel = state.model === null
    setNameError(missingName ? commonT('required') : undefined)
    setModelError(missingModel)
    if (missingName || missingModel) return
    const body = installBody(state, plan)
    if (!body) return
    setError(null)
    install.mutate(body, {
      onError: (cause) => setError(agentStoreErrorMessage(cause, t, t('install.error'))),
      onSuccess: async (result) => {
        clear()
        pushToast({ body: t('install.added', { name: result.name }), title: result.name })
        await onClose()
        void navigate(`/admin/agents/${result.agentId}`)
      },
    })
  }

  return (
    <form
      className="grid gap-5"
      data-testid="install-listing-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <FormField error={nameError} label={t('install.name')} required>
        <Input
          maxLength={80}
          onChange={(event) => { patch({ name: event.target.value }); setNameError(undefined) }}
          value={state.name}
        />
      </FormField>

      <div className="grid gap-2" data-testid="install-visibility">
        <p className="text-sm font-medium text-[color:var(--tx)]">{t('install.visibility')}</p>
        <AgentVisibilityPicker onChange={(visibility) => patch({ visibility })} value={state.visibility} />
        <p className="text-xs text-[color:var(--tx3)]">{t('install.visibilityHelp')}</p>
      </div>

      <div className="grid gap-1" data-testid="install-model">
        <AgentModelField
          disabled={false}
          loading={false}
          model={state.model?.model ?? ''}
          onSelect={(model) => { patch({ model }); setModelError(false) }}
          options={options}
          provider={state.model?.provider ?? ''}
          selected={state.model}
          streaming={false}
          teamAgent={state.visibility === 'team'}
          error={modelError ? t('install.modelRequired') : undefined}
        />
        {plan.modelHint ? (
          <p className="text-xs text-[color:var(--tx3)]" data-testid="install-model-hint">
            {t('install.publishedOn', { model: plan.modelHint.displayName })}
          </p>
        ) : null}
      </div>

      <fieldset className="grid gap-2 border-0 p-0" data-testid="install-starts-with">
        <legend className="mb-2 text-sm font-medium text-[color:var(--tx)]">{t('install.startsWith')}</legend>
        <Checkbox
          checked
          description={t('install.alwaysIncluded')}
          disabled
          label={t('install.instructions')}
          onChange={() => undefined}
        />
        {groups.documents > 0 ? (
          <Checkbox
            checked={state.include.documents}
            label={t('install.documents', { count: groups.documents })}
            onChange={(on) => setInclude('documents', on)}
          />
        ) : null}
        {groups.learned > 0 ? (
          <Checkbox
            checked={state.include.learned}
            label={t('install.learned', { count: groups.learned })}
            onChange={(on) => setInclude('learned', on)}
          />
        ) : null}
        {groups.checklists > 0 ? (
          <Checkbox
            checked={state.include.checklists}
            label={t('install.checklists', { count: groups.checklists })}
            onChange={(on) => setInclude('checklists', on)}
          />
        ) : null}
        {groups.schedules > 0 ? (
          <Checkbox
            checked={state.include.schedules}
            description={t('install.schedulesHelp')}
            label={t('install.schedules', { count: groups.schedules })}
            onChange={(on) => setInclude('schedules', on)}
          />
        ) : null}
      </fieldset>

      {plan.tools.length > 0 || plan.apps.length > 0 || plan.grants.length > 0 ? (
        <div className="grid gap-3" data-testid="install-can-use">
          <p className="text-sm font-medium text-[color:var(--tx)]">{t('install.canUse')}</p>
          {plan.tools.length > 0 ? (
            <div className="grid gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-[color:var(--tx2)]">
                  {t('install.toolsSummary', { count: state.tools.size })}
                </span>
                <button
                  aria-expanded={toolsOpen}
                  className="admin-button admin-button-compact admin-button-secondary"
                  data-testid="install-choose-tools"
                  onClick={() => setToolsOpen((current) => !current)}
                  type="button"
                >
                  {t('install.chooseTools')}
                </button>
              </div>
              {toolsOpen ? (
                <div className="grid gap-2 sm:grid-cols-2" data-testid="install-tools">
                  {plan.tools.map((tool) => (
                    <Checkbox
                      checked={state.tools.has(tool.id)}
                      key={tool.id}
                      label={tool.name}
                      onChange={(on) => patch({ tools: toggled(state.tools, tool.id, on) })}
                    />
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
          {plan.apps.map((app) => (
            <div
              className="flex items-center justify-between gap-3"
              data-app-state={app.state}
              data-testid={`install-app-${app.catalogueKey}`}
              key={app.catalogueKey}
            >
              <div className="min-w-0">
                <p className="truncate text-sm text-[color:var(--tx)]">{app.name}</p>
                {app.state !== 'connected' ? (
                  <p className="text-xs text-[color:var(--tx3)]">
                    {app.state === 'connectable' ? t('install.appNotConnected') : t('install.appUnavailable')}
                  </p>
                ) : null}
              </div>
              <Switch
                checked={app.state === 'connected' && state.apps.has(app.catalogueKey)}
                disabled={app.state !== 'connected'}
                label={app.name}
                onChange={(on) => patch({ apps: toggled(state.apps, app.catalogueKey, on) })}
              />
            </div>
          ))}
          {grantNames.length > 0 ? (
            <p className="text-xs leading-5 text-[color:var(--tx3)]" data-testid="install-still-needs">
              {t('install.stillNeeds', { list: grantNames.join(', ') })}
            </p>
          ) : null}
        </div>
      ) : null}

      <FormError>{error ?? saveError}</FormError>
      <FormActions>
        <button
          className="admin-button admin-button-secondary"
          disabled={install.isPending}
          onClick={onClose}
          type="button"
        >
          {t('install.cancel')}
        </button>
        <button
          className="admin-button admin-button-primary"
          data-testid="install-submit"
          disabled={install.isPending}
          type="submit"
        >
          {install.isPending ? t('install.submitting') : t('install.submit')}
        </button>
      </FormActions>
    </form>
  )
}

/**
 * Adding a listing to the selected team. Everything is the installer's to
 * choose — the name, who can use it, the model, what it starts with and what it
 * may use — and the listing only supplies what each starts as.
 */
export const InstallListingDialog = ({ listing, onClose, open }: InstallListingDialogProps) => {
  const { t } = useTranslation('agentStore')
  const unavailable = listing.status !== 'listed' ? 'listing.notListedNotice'
    : listing.viewer?.canInstall === false ? 'listing.cannotCreate' : null
  const { plan, options, read } = useInstallOptions(listing.slug, open && !unavailable)
  const planCode = agentStoreErrorCode(plan.error)
  const refused = unavailable ? t(unavailable)
    : planCode === 'AGENT_STORE_INSTALL_REFUSED' || planCode === 'AGENT_STORE_LISTING_NOT_FOUND'
      ? t(`errors.${planCode}`) : null
  const title = !refused && plan.data?.teamName
    ? t('install.title', { name: listing.name, team: plan.data.teamName })
    : t('install.titleNoTeam', { name: listing.name })

  return (
    <Dialog description={t('install.intro')} onClose={onClose} open={open} size="lg" title={title}>
      {refused ? (
        <Notice data-testid="install-refused" role="alert" tone="warning">{refused}</Notice>
      ) : !plan.data || read.isError || read.isLoading ? (
        <div data-testid={read.isError ? 'install-plan-error' : undefined} role={read.isError ? 'alert' : undefined}>
          <QueryState errorLabel={t('install.planError')} loadingLabel={t('store.loading')}
            loadingVariant="detail" query={read}>
            {() => null}
          </QueryState>
        </div>
      ) : (
        <InstallForm
          // A different listing is a different form: never carry one agent's choices to the next.
          key={listing.slug}
          onClose={onClose}
          options={options}
          plan={plan.data}
          slug={listing.slug}
        />
      )}
    </Dialog>
  )
}

export function useInstallOptions(slug: string, open: boolean) {
  const plan = useAgentInstallPlan(slug, open)
  const loadModels = open && plan.isSuccess && !plan.isPlaceholderData
  const modelOptions = useAgentModelOptions(undefined, { enabled: loadModels })
  const { t: tiersT } = useTranslation('modelTiers')
  const offers = useModelTierOffers(undefined, loadModels)
  // The initial model depends on all three responses. A failed read is
  // different from an empty catalogue or a plan without a recommendation.
  const sources = loadModels ? [plan, modelOptions, offers] : [plan]
  const failed = sources.filter((source) => source.isError)
  const read = {
    isError: failed.length > 0,
    isLoading: !failed.length && sources.some((source) => !source.data || source.isPlaceholderData),
    refetch: () => { for (const source of failed) void source.refetch() },
  }
  // A new agent starts on one of the team's tiers or the installer's own
  // plan; its own page is the doorway to a model on the owner's computer.
  const options = useMemo(
    () => choosableModelOptions([
      ...(modelOptions.data ?? []).filter((option) =>
        modelOptionSource(option) !== 'local' && modelOptionSource(option) !== 'ledger'),
      ...tierOptions(offers.data?.tiers ?? [], tiersT),
    ]),
    [modelOptions.data, offers.data, tiersT],
  )
  return { plan, options, read }
}
