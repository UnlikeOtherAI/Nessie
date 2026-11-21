import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DocumentPublicLinkRead } from '@nessie/schemas'
import {
  useCreateDocumentPublicLink, useDocumentPublicLink, useRevokeDocumentPublicLink,
} from '../../../facades/knowledge/public-links'
import { useAdministratorContacts } from '../../../facades/users/administrator-contacts'
import { useUsers } from '../../../facades/users/hooks'
import { formatDateTime } from '../../../i18n/formatters'
import { claimError } from '../../../lib/claimed-errors'
import { AdministratorContact } from '../../shared/AdministratorContact'
import { Dialog } from '../../shared/Dialog'
import { FormError } from '../../shared/FormActions'
import { Section } from '../../shared/PageBody'
import { QueryState } from '../../shared/QueryState'
import { SwitchRow } from '../../shared/SwitchRow'

export const DocumentPublicLinkControls = ({ read, contacts, sharer, pending, error, onChange }: {
  read: DocumentPublicLinkRead; contacts: readonly string[]; sharer: string | null
  pending: boolean; error: boolean; onChange: (checked: boolean) => void
}) => {
  const { t, i18n } = useTranslation('knowledgeContent')
  const [copy, setCopy] = useState<{ url: string; failed: boolean } | null>(null)
  const { link, blockedBy, canManage } = read
  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setCopy({ url, failed: false })
    } catch {
      setCopy({ url, failed: true })
    }
  }
  return <div className="grid gap-3">
    {canManage && !blockedBy ? <SwitchRow checked={Boolean(link)} disabled={pending}
      label={t('publicLinks.anyone')} onChange={onChange} />
      : <p className="text-sm font-medium">{t(link && !blockedBy ? 'publicLinks.anyone' : 'publicLinks.off')}</p>}
    {blockedBy === 'policy' ? (
      <AdministratorContact names={contacts} what={t('publicLinks.blockedPolicy')} />
    ) : blockedBy ? (
      <p className="text-sm text-[color:var(--tx2)]">
        {t(blockedBy === 'kind' ? 'publicLinks.blockedKind' : 'publicLinks.blockedSensitivity')}
      </p>
    ) : null}
    {link ? <>
      <p className="text-sm text-[color:var(--tx2)]">{t('publicLinks.sharedByOn', {
        name: sharer ?? t('publicLinks.unknownSharer'),
        date: formatDateTime(link.createdAt, i18n.language),
      })}</p>
      {!blockedBy ? <div className="flex min-w-0 flex-wrap items-center gap-2">
        {canManage ? <>
          <input aria-label={t('publicLinks.link')} className="admin-input min-h-11! min-w-0 flex-1" readOnly value={link.url} />
          <button className="admin-button admin-button-secondary min-h-11!" disabled={pending}
            onClick={() => void copyLink(link.url)} type="button">{t('publicLinks.copy')}</button>
        </> : <p className="min-w-0 break-all text-sm">{link.url}</p>}
      </div> : null}
      {copy?.url === link.url ? <p className="text-sm" role="status">
        {t(copy.failed ? 'publicLinks.copyFailed' : 'publicLinks.copied')}
      </p> : null}
      {canManage ? <button className="admin-button admin-button-secondary min-h-11! justify-self-start"
        disabled={pending} onClick={() => onChange(false)} type="button">{t('publicLinks.stop')}</button> : null}
    </> : null}
    <FormError>{error ? t('publicLinks.saveFailed') : null}</FormError>
  </div>
}

export const DocumentPublicLinkSection = ({ pageId }: { pageId: string }) => {
  const { t } = useTranslation('knowledgeContent')
  const read = useDocumentPublicLink(pageId)
  const create = useCreateDocumentPublicLink()
  const revoke = useRevokeDocumentPublicLink()
  const { data: people } = useUsers(Boolean(read.data?.link))
  const contacts = useAdministratorContacts(read.data?.blockedBy === 'policy')
  const [error, setError] = useState(false)
  const onChange = (checked: boolean) => {
    setError(false)
    const mutation = checked ? create : revoke
    mutation.mutate(pageId, { onError: cause => { claimError(cause); setError(true) } })
  }
  return <Section title={t('publicLinks.section')}>
    <QueryState errorLabel={t('publicLinks.loadFailed')} loadingLabel={t('publicLinks.loadingSharing')} query={read}>
      {() => read.data ? <DocumentPublicLinkControls contacts={contacts} error={error} onChange={onChange}
        pending={create.isPending || revoke.isPending} read={read.data}
        sharer={people?.find(person => person.id === read.data?.link?.createdByUserId)?.displayName ?? null} /> : null}
    </QueryState>
  </Section>
}

export const DocumentPublicLinkDialog = ({ pageId, title, onClose }: {
  pageId: string; title: string; onClose: () => void
}) => {
  const { t } = useTranslation('knowledgeContent')
  return <Dialog onClose={onClose} open title={t('publicLinks.sharingTitle', { title })}>
    <DocumentPublicLinkSection pageId={pageId} />
  </Dialog>
}
