import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import { Icon } from '../../components/primitives/icons'
import { ConfirmMutationDialog } from '../../components/shared/ConfirmMutationDialog'
import { CopyField } from '../../components/shared/CopyField'
import { DataTable } from '../../components/shared/DataTable'
import { EmptyState } from '../../components/shared/EmptyState'
import { FormActions, FormError, FormSuccess } from '../../components/shared/FormActions'
import { Input, Textarea } from '../../components/shared/FormControls'
import { FormField } from '../../components/shared/FormField'
import { PageBody, Section } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { SwitchRow } from '../../components/shared/SwitchRow'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import {
  useCreateSiteAgentInstallation, useDeleteSiteAgentInstallation, useSiteAgentInstallation,
  useSiteAgentInstallations, useUpdateSiteAgentInstallation,
  type SiteAgentInput, type SiteAgentInstallation,
} from '../../facades/site-agents/hooks'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { siteAgentSnippet } from '../../lib/site-agent-snippet'

import { SiteAgentHostIdentityForm } from '../../components/features/site-agents/SiteAgentHostIdentityForm'
import { AgentsHomeTabs } from '../../components/features/agents/AgentsHomeTabs'

const home = '/admin/site-agents'
const detailPath = (id: string) => `${home}/${encodeURIComponent(id)}`
const errorText = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback
type SiteAgentFieldErrors = Partial<Record<'name' | 'frontendOrigin', string>>
const validateSiteAgent = (input: SiteAgentInput, required: string, invalid: string): SiteAgentFieldErrors => {
  const errors: SiteAgentFieldErrors = {}
  if (!input.name.trim()) errors.name = required
  if (!input.frontendOrigin.trim()) errors.frontendOrigin = required
  else {
    try {
      const origin = new URL(input.frontendOrigin)
      if (origin.protocol !== 'http:' && origin.protocol !== 'https:') errors.frontendOrigin = invalid
    } catch { errors.frontendOrigin = invalid }
  }
  return errors
}

const useAccess = () => {
  const isAdmin = useIsOrganizationAdmin()
  const teamId = useAuthSession().me?.context.teamId
  return { allowed: isAdmin && Boolean(teamId), isAdmin, teamId }
}

const AccessMessage = ({ isAdmin }: { isAdmin: boolean }) => {
  const { t } = useTranslation('siteAgents')
  return <EmptyState title={t(isAdmin ? 'chooseTeamTitle' : 'adminOnlyTitle')}>
    {t(isAdmin ? 'chooseTeam' : 'adminOnly')}
  </EmptyState>
}

export const SiteAgentsPage = () => {
  const { t } = useTranslation('siteAgents')
  const { t: agentsT } = useTranslation('agents')
  const navigate = useOpenRoute()
  const access = useAccess()
  const query = useSiteAgentInstallations(access.teamId, access.allowed)
  const rows = query.data ?? []

  return <div className="flex h-full min-h-0 flex-col">
    <ScreenHeader title={agentsT('list.title')}
      actions={access.allowed ? [{ id: 'new-site-agent', label: t('add'), primary: true, priority: 1,
        onSelect: () => void navigate(`${home}/new`) }] : []} />
    <AgentsHomeTabs />
    <PageBody>
      {!access.allowed ? <AccessMessage isAdmin={access.isAdmin} /> : <>
        <p className="text-sm text-[color:var(--tx2)]">{t('intro')}</p>
        <QueryState query={query} loadingLabel={t('loading')} errorLabel={t('loadError')}>
          {() => rows.length === 0 ? <EmptyState title={t('emptyTitle')}>
            <p>{t('empty')}</p>
            <button className="admin-button admin-button-primary mt-4" type="button"
              onClick={() => void navigate(`${home}/new`)}>{t('add')}</button>
          </EmptyState> : <DataTable
            columns={[
              { key: 'name', header: t('name'), render: (row: SiteAgentInstallation) => row.name },
              { key: 'site', header: t('site'), render: (row: SiteAgentInstallation) => row.frontendOrigin },
              { key: 'state', header: t('status'), render: () => t('draftStatus') },
            ]}
            expandable={false} label={t('title')} onRowClick={(row) => void navigate(detailPath(row.id))}
            rowActionLabel={(row) => t('open', { name: row.name })} rowKey={(row) => row.id}
            rows={rows} stackBelowSm
          />}
        </QueryState>
      </>}
    </PageBody>
  </div>
}

const Fields = ({ errors, input, setInput }: {
  errors: SiteAgentFieldErrors
  input: SiteAgentInput
  setInput: (input: SiteAgentInput) => void
}) => {
  const { t } = useTranslation('siteAgents')
  return <>
    <FormField error={errors.name} label={t('name')} required><Input maxLength={80} value={input.name}
      onChange={(event) => setInput({ ...input, name: event.target.value })} /></FormField>
    <FormField error={errors.frontendOrigin} label={t('site')} help={t('siteHelp')} required>
      <Input maxLength={255} placeholder="https://example.com" type="url"
        value={input.frontendOrigin}
        onChange={(event) => setInput({ ...input, frontendOrigin: event.target.value })} />
    </FormField>
    <SwitchRow checked={input.conversationEnabled ?? false} label={t('conversationEnabled')}
      description={t('conversationHelp')}
      onChange={(conversationEnabled) => setInput({ ...input, conversationEnabled })} />
    <FormField label={t('instructions')} help={t('instructionsHelp')}>
      <Textarea maxLength={20_000} rows={8} value={input.instructions}
        onChange={(event) => setInput({ ...input, instructions: event.target.value })} />
    </FormField>
  </>
}

export const NewSiteAgentPage = () => {
  const { t } = useTranslation('siteAgents')
  const navigate = useOpenRoute()
  const access = useAccess()
  const mutation = useCreateSiteAgentInstallation()
  const [id] = useState(() => crypto.randomUUID())
  const [input, setInput] = useState<SiteAgentInput>({ name: '', frontendOrigin: '', instructions: '' })
  const [fieldErrors, setFieldErrors] = useState<SiteAgentFieldErrors>({})
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const errors = validateSiteAgent(input, t('requiredField'), t('invalidSite'))
    setFieldErrors(errors)
    if (Object.keys(errors).length > 0) return
    try {
      const row = await mutation.mutateAsync({ id, ...input })
      await navigate(detailPath(row.id), { replace: true })
    } catch { /* The form shows the rejected request. The same id survives retry. */ }
  }
  return <div className="flex h-full min-h-0 flex-col">
    <ScreenHeader leading={<Icon name="apps" />} title={t('newTitle')} />
    <PageBody>
      {!access.allowed ? <AccessMessage isAdmin={access.isAdmin} /> : <>
        <p className="text-sm text-[color:var(--tx2)]">{t('createIntro')}</p>
        <form className="grid gap-5" noValidate onSubmit={(event) => void submit(event)}>
          <Fields errors={fieldErrors} input={input} setInput={(next) => { setInput(next); setFieldErrors({}) }} />
          <FormError>{mutation.error ? errorText(mutation.error, t('saveError')) : null}</FormError>
          <FormActions><button className="admin-button admin-button-secondary" type="button"
            onClick={() => void navigate(home)}>{t('cancel')}</button>
            <button className="admin-button admin-button-primary" disabled={mutation.isPending}
              type="submit">{mutation.isPending ? t('saving') : t('saveSetup')}</button></FormActions>
        </form>
      </>}
    </PageBody>
  </div>
}

const SiteAgentEditor = ({ onDeleted, row }: { onDeleted?: () => void; row: SiteAgentInstallation }) => {
  const { t } = useTranslation('siteAgents')
  const navigate = useOpenRoute()
  const [input, setInput] = useState<SiteAgentInput>({
    name: row.name, frontendOrigin: row.frontendOrigin, instructions: row.instructions,
    conversationEnabled: row.conversationEnabled,
  })
  const [fieldErrors, setFieldErrors] = useState<SiteAgentFieldErrors>({})
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [saved, setSaved] = useState(false)
  const update = useUpdateSiteAgentInstallation()
  const remove = useDeleteSiteAgentInstallation()
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setSaved(false)
    const errors = validateSiteAgent(input, t('requiredField'), t('invalidSite'))
    setFieldErrors(errors)
    if (Object.keys(errors).length > 0) return
    try { await update.mutateAsync({ id: row.id, input }); setSaved(true) }
    catch { /* Rejection stays beside the form. */ }
  }
  return <>
    <p className="text-sm text-[color:var(--tx2)]">{t('draftExplanation')}</p>
    {row.conversationEnabled ? <button className="admin-button admin-button-secondary w-fit" type="button"
      onClick={() => void navigate(`/admin/agents/${row.agentId}`)}>{t('openAgent')}</button> : null}
    {row.scriptUrl ? <Section title={t('installTitle')}>
      <CopyField label={t('installCode')} value={siteAgentSnippet(row.scriptUrl, row.publicId)} />
      <p className="mt-3 text-sm text-[color:var(--tx2)]">{t('installHelp', { origin: row.frontendOrigin })}</p>
      <p className="mt-2 text-sm text-[color:var(--tx2)]">{t('installBilling')}</p>
    </Section> : null}
    <Section title={t('setupTitle')}>
      <form className="grid gap-5" noValidate onSubmit={(event) => void submit(event)}>
        <Fields errors={fieldErrors} input={input} setInput={(next) => {
          setInput(next)
          setSaved(false)
          setFieldErrors({})
        }} />
        <FormError>{update.error ? errorText(update.error, t('saveError')) : null}</FormError>
        <FormSuccess>{saved ? t('saved') : null}</FormSuccess>
        <FormActions destructive={<button className="admin-button admin-button-danger" type="button"
          onClick={() => setConfirmDelete(true)}>{t('delete')}</button>}>
          <button className="admin-button admin-button-primary" disabled={update.isPending}
            type="submit">{update.isPending ? t('saving') : t('save')}</button>
        </FormActions>
      </form>
    </Section>
    <SiteAgentHostIdentityForm id={row.id} />
    <ConfirmMutationDialog
      body={t('deleteBody')}
      cancelLabel={t('cancel')}
      confirmLabel={t('delete')}
      errorFallback={t('deleteError')}
      mutation={remove}
      onClose={() => setConfirmDelete(false)}
      onSuccess={onDeleted ?? (() => { void navigate(home, { replace: true }) })}
      open={confirmDelete}
      title={t('deleteTitle', { name: row.name })}
      variables={row.id}
    />
  </>
}

export const SiteAgentDetailPage = () => {
  const { t } = useTranslation('siteAgents')
  const navigate = useOpenRoute()
  const access = useAccess()
  const { installationId } = useParams()
  const query = useSiteAgentInstallation(access.teamId, installationId, access.allowed)
  return <div className="flex h-full min-h-0 flex-col">
    <ScreenHeader leading={<Icon name="apps" />} title={query.data?.name ?? t('detailTitle')} />
    <PageBody>
      {!access.allowed ? <AccessMessage isAdmin={access.isAdmin} /> :
        <QueryState query={query} loadingLabel={t('loading')} errorLabel={t('loadError')}>
          {() => query.data
            ? <SiteAgentEditor key={query.data.id}
              onDeleted={() => void navigate(home, { replace: true })} row={query.data} />
            : null}
        </QueryState>}
    </PageBody>
  </div>
}
