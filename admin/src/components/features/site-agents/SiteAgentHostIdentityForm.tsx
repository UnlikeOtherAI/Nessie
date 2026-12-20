import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { FormActions, FormError, FormSuccess } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input, Textarea } from '../../shared/FormControls'
import { Section } from '../../shared/PageBody'
import { QueryState } from '../../shared/QueryState'
import { useConfigureSiteAgentHostIdentity, useSiteAgentHostIdentity,
  type SiteAgentHostIdentity } from '../../../facades/site-agents/host-identity'

export type HostIdentityValidation =
  | { ok: true; externalTenantRef: string; publicKey: Record<string, string> }
  | { ok: false; tenantErrorKey?: 'requiredField'; keyErrorKey?: 'requiredField' | 'hostKeyInvalid' }

/** Validate both required fields together so submitting an empty form flags every missing field inline. */
export const validateHostIdentityInput = (tenant: string, key: string): HostIdentityValidation => {
  const externalTenantRef = tenant.trim()
  const trimmedKey = key.trim()
  const tenantErrorKey = externalTenantRef.length === 0 ? 'requiredField' : undefined
  let keyErrorKey: 'requiredField' | 'hostKeyInvalid' | undefined
  let publicKey: Record<string, string> | undefined

  if (trimmedKey.length === 0) {
    keyErrorKey = 'requiredField'
  } else {
    try {
      publicKey = z.record(z.string(), z.string()).parse(JSON.parse(trimmedKey))
    } catch {
      keyErrorKey = 'hostKeyInvalid'
    }
  }

  if (tenantErrorKey || keyErrorKey || !publicKey) {
    return { ok: false, ...(tenantErrorKey ? { tenantErrorKey } : {}), ...(keyErrorKey ? { keyErrorKey } : {}) }
  }
  return { ok: true, externalTenantRef, publicKey }
}

const Editor = ({ id, current }: { id: string; current: SiteAgentHostIdentity | null }) => {
  const { t } = useTranslation('siteAgents')
  const tenantInputRef = useRef<HTMLInputElement>(null)
  const keyInputRef = useRef<HTMLTextAreaElement>(null)
  const [tenant, setTenant] = useState(current?.externalTenantRef ?? '')
  const [key, setKey] = useState(current ? JSON.stringify(current.publicKey, null, 2) : '')
  const [tenantError, setTenantError] = useState<string | undefined>()
  const [keyError, setKeyError] = useState<string | undefined>()
  const [saved, setSaved] = useState(false)
  const mutation = useConfigureSiteAgentHostIdentity(id)
  const submit = async (event: FormEvent, enabled = true) => {
    event.preventDefault()
    setTenantError(undefined)
    setKeyError(undefined)
    setSaved(false)
    const validated = validateHostIdentityInput(tenant, key)
    if (!validated.ok) {
      if (validated.tenantErrorKey) setTenantError(t(validated.tenantErrorKey))
      if (validated.keyErrorKey) setKeyError(t(validated.keyErrorKey))
      if (validated.tenantErrorKey) tenantInputRef.current?.focus()
      else if (validated.keyErrorKey) keyInputRef.current?.focus()
      return
    }
    try {
      await mutation.mutateAsync({
        publicKey: validated.publicKey,
        externalTenantRef: validated.externalTenantRef,
        enabled,
      })
      setSaved(true)
    } catch {
      /* The form displays the rejected authorization. */
    }
  }
  return <form className="grid min-w-0 grid-cols-1 gap-5" noValidate onSubmit={(event) => void submit(event)}>
    <p className="text-sm text-[color:var(--tx2)]">{t('hostIdentityHelp')}</p>
    {current?.health === 'reauthorization_required' || current?.health === 'unavailable'
      ? <p role="status">{t(current.health === 'reauthorization_required' ? 'hostReauthorize' : 'hostUnavailable')}</p> : null}
    <FormField error={tenantError} label={t('hostTenant')} required>
      <Input
        maxLength={128}
        onChange={(event) => { setTenant(event.target.value); setTenantError(undefined) }}
        ref={tenantInputRef}
        value={tenant}
      />
    </FormField>
    <FormField error={keyError} label={t('hostKey')} required>
      <Textarea
        onChange={(event) => { setKey(event.target.value); setKeyError(undefined) }}
        ref={keyInputRef}
        rows={8}
        value={key}
      />
    </FormField>
    <FormError>{mutation.error ? t('saveError') : null}</FormError>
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
