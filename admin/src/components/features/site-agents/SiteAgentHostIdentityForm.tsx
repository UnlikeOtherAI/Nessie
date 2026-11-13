import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { FormActions, FormError, FormSuccess } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input, Textarea } from '../../shared/FormControls'
import { Section } from '../../shared/PageBody'
import { QueryState } from '../../shared/QueryState'
import { useConfigureSiteAgentHostIdentity, useSiteAgentHostIdentity,
  type SiteAgentHostIdentity } from '../../../facades/site-agents/host-identity'

const Editor = ({ id, current }: { id: string; current: SiteAgentHostIdentity | null }) => {
  const { t } = useTranslation('siteAgents')
  const [tenant, setTenant] = useState(current?.externalTenantRef ?? '')
  const [key, setKey] = useState(current ? JSON.stringify(current.publicKey, null, 2) : '')
  const [invalid, setInvalid] = useState(false)
  const [saved, setSaved] = useState(false)
  const mutation = useConfigureSiteAgentHostIdentity(id)
  const submit = async (event: FormEvent, enabled = true) => {
    event.preventDefault(); setInvalid(false); setSaved(false)
    let publicKey: Record<string, string>
    try { publicKey = z.record(z.string(), z.string()).parse(JSON.parse(key)) }
    catch { setInvalid(true); return }
    try { await mutation.mutateAsync({ publicKey, externalTenantRef: tenant, enabled }); setSaved(true) }
    catch { /* The form displays the rejected authorization. */ }
  }
  return <form className="grid min-w-0 grid-cols-1 gap-5" onSubmit={(event) => void submit(event)}>
    <p className="text-sm text-[color:var(--tx2)]">{t('hostIdentityHelp')}</p>
    {current?.health === 'reauthorization_required' || current?.health === 'unavailable'
      ? <p role="status">{t(current.health === 'reauthorization_required' ? 'hostReauthorize' : 'hostUnavailable')}</p> : null}
    <FormField label={t('hostTenant')} required><Input value={tenant} maxLength={128}
      onChange={(event) => setTenant(event.target.value)} /></FormField>
    <FormField label={t('hostKey')} required><Textarea value={key} rows={8}
      onChange={(event) => setKey(event.target.value)} /></FormField>
    <FormError>{invalid ? t('hostKeyInvalid') : mutation.error ? t('saveError') : null}</FormError>
    <FormSuccess>{saved ? t('saved') : null}</FormSuccess>
    <FormActions className="flex-wrap" destructive={current?.enabled ? <button type="button" disabled={mutation.isPending}
      className="admin-button admin-button-danger" onClick={(event) => void submit(event, false)}>
      {t('hostDisable')}</button> : undefined}>
      <button type="submit" disabled={mutation.isPending} className="admin-button admin-button-primary">
        {mutation.isPending ? t('saving') : t('hostAuthorize')}</button>
    </FormActions>
  </form>
}
export const SiteAgentHostIdentityForm = ({ id }: { id: string }) => {
  const { t } = useTranslation('siteAgents')
  const query = useSiteAgentHostIdentity(id)
  return <Section title={t('hostIdentityTitle')}>
    <QueryState query={query} loadingVariant="detail"
      loadingLabel={t('loading')} errorLabel={t('loadError')}>
      {() => <Editor key={query.data?.revision ?? 'new'} id={id} current={query.data ?? null} />}
    </QueryState>
  </Section>
}
