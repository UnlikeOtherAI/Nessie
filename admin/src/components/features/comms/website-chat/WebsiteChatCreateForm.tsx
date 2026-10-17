import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { useCreateWebsiteChat } from '../../../../facades/comms/website-chat'
import { Input } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { normaliseWebsiteChatDomain } from './website-chat-snippet'

/**
 * The one step between pressing Add website chat and designing it: a name
 * for the channel and, when the person already knows it, the website. Both
 * can change later on the page, so neither is in the way.
 */
export const WebsiteChatCreateForm = ({ onBack, onCreated }: {
  onBack: () => void
  onCreated: (endpointId: string) => void
}) => {
  const { t } = useTranslation('websiteChat')
  const create = useCreateWebsiteChat()
  const [label, setLabel] = useState('')
  const [domain, setDomain] = useState('')
  const [domainError, setDomainError] = useState<string | undefined>(undefined)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const typed = domain.trim()
    const normalised = typed ? normaliseWebsiteChatDomain(typed) : null
    if (typed && !normalised) {
      setDomainError(t('add.domainInvalid'))
      return
    }
    setDomainError(undefined)
    try {
      const { endpointId } = await create.mutateAsync({
        label: label.trim() || t('add.namePlaceholder'),
        ...(normalised ? { domain: normalised } : {}),
      })
      onCreated(endpointId)
    } catch {
      // The mutation's error state renders under the form.
    }
  }

  return (
    <form
      className="grid gap-3 py-1"
      data-testid="add-channel-web-form"
      onSubmit={(event) => void submit(event)}
    >
      <FormField help={t('add.nameHelp')} label={t('add.nameLabel')}>
        <Input
          autoFocus
          maxLength={80}
          onChange={(event) => setLabel(event.target.value)}
          placeholder={t('add.namePlaceholder')}
          value={label}
        />
      </FormField>
      <FormField error={domainError} help={t('add.domainHelp')} label={t('add.domainLabel')}>
        <Input
          inputMode="url"
          mono
          onChange={(event) => { setDomain(event.target.value); setDomainError(undefined) }}
          placeholder={t('add.domainPlaceholder')}
          spellCheck={false}
          value={domain}
        />
      </FormField>
      <div className="flex items-center justify-between gap-3">
        <button className="text-sm text-[color:var(--lnk)] hover:underline" onClick={onBack} type="button">
          {t('add.back')}
        </button>
        <button className="admin-button admin-button-primary" disabled={create.isPending} type="submit">
          {t('add.create')}
        </button>
      </div>
      {create.isError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{t('add.createError')}</p> : null}
    </form>
  )
}
