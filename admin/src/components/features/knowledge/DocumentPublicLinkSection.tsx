import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DocumentPublicLinkRead } from '@nessie/schemas'
import {
  useCreateDocumentPublicLink, useDocumentPublicLink, useRevokeDocumentPublicLink,
} from '../../../facades/knowledge/public-links'
import { useCurrentOrganization } from '../../../facades/organization/hooks'
import { useAdministratorContacts } from '../../../facades/users/administrator-contacts'
import { useUsers } from '../../../facades/users/hooks'
import { formatDateTime } from '../../../i18n/formatters'
import { claimError } from '../../../lib/claimed-errors'
import { Notice } from '../../primitives/Notice'
import { AdministratorContact } from '../../shared/AdministratorContact'
import { FormError } from '../../shared/FormActions'
import { QueryState } from '../../shared/QueryState'
import { SwitchRow } from '../../shared/SwitchRow'
import type { ShareSubjectKind } from './finder/sharing-copy'

export const publicLinkOpens = (read?: DocumentPublicLinkRead): boolean => Boolean(read?.link && !read.blockedBy)

export const DocumentPublicLinkControls = ({ read, contacts, sharer, pending, error, onChange, organization, kind }: {
  read: DocumentPublicLinkRead; contacts: readonly string[]; sharer: string | null
  pending: boolean; error: boolean; onChange: (checked: boolean) => void
  organization?: string; kind?: ShareSubjectKind
}) => {
  const { t, i18n } = useTranslation('knowledgeContent')
  const [copy, setCopy] = useState<{ url: string; failed: boolean } | null>(null)
  const { link, blockedBy, canManage } = read
  const opens = publicLinkOpens(read)
  const organizationName = organization ?? t('publicLinks.yourOrganization')
  const description = t('publicLinks.anyoneDescription', { organization: organizationName })
  const headline = t('publicLinks.blockedHeadline')
  const showSwitch = canManage && (!blockedBy || link)
  const blockedKind = kind === 'spreadsheet' ? 'publicLinks.blockedSpreadsheet'
    : kind === 'folder' ? 'publicLinks.blockedFolder' : kind === 'package' ? 'publicLinks.blockedPackage'
      : 'publicLinks.blockedKind'
  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setCopy({ url, failed: false })
    } catch {
      setCopy({ url, failed: true })
    }
  }
  return <div className="grid gap-3">
    {showSwitch ? <SwitchRow checked={Boolean(link)} clickableRow description={description} disabled={pending}
      label={t(blockedBy ? 'publicLinks.keepLink' : 'publicLinks.anyone')} onChange={onChange} />
      : <div>
        <p className="text-sm font-medium">{t(opens ? 'publicLinks.anyone' : 'publicLinks.off')}</p>
        <p className="mt-0.5 text-xs text-[color:var(--tx3)]">{description}</p>
      </div>}
    {blockedBy === 'policy' ? (
      <AdministratorContact headline={headline} names={contacts}
        what={t('publicLinks.blockedPolicy', { organization: organizationName })}
        ask={names => names ? t('publicLinks.askToEnable', { names }) : t('publicLinks.askAdminToEnable')} />
    ) : blockedBy ? (
      <Notice size="sm" tone="info">
        <strong className="block">{headline}</strong>
        <span>{t(blockedBy === 'kind' ? blockedKind : 'publicLinks.blockedSensitivity')}</span>
      </Notice>
    ) : null}
    {link ? <div className="grid gap-2">
      {opens ? <>
        <div className="flex min-w-0 items-center gap-2">
          <input aria-label={t('publicLinks.link')} className="admin-input min-h-11 min-w-0 flex-1"
            onClick={event => event.currentTarget.select()} onFocus={event => event.currentTarget.select()}
            readOnly value={link.url} />
          <button className="admin-button admin-button-secondary min-h-11" disabled={pending}
            onClick={() => void copyLink(link.url)} type="button">{t('publicLinks.copy')}</button>
        </div>
        <p className="text-xs text-[color:var(--tx3)]">{t('publicLinks.revocationDescription')}</p>
      </> : null}
      <p className="text-xs text-[color:var(--tx2)]">{t('publicLinks.sharedByOn', {
        name: sharer ?? t('publicLinks.unknownSharer'),
        date: formatDateTime(link.createdAt, i18n.language),
      })}</p>
      {copy?.url === link.url && opens ? <p className="text-sm" role="status">
        {t(copy.failed ? 'publicLinks.copyFailed' : 'publicLinks.copied')}
      </p> : null}
    </div> : null}
    {!canManage ? <p className="text-xs text-[color:var(--tx3)]">{t('publicLinks.askEditor')}</p> : null}
    <FormError>{error ? t('publicLinks.saveFailed') : null}</FormError>
  </div>
}

export const DocumentPublicLinkSection = ({ pageId, kind, read }: {
  pageId: string; kind?: ShareSubjectKind; read: ReturnType<typeof useDocumentPublicLink>
}) => {
  const { t } = useTranslation('knowledgeContent')
  const organization = useCurrentOrganization()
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
  return <div className="border-t border-[color:var(--sep)] pt-3">
    <QueryState errorLabel={t('publicLinks.loadFailed')} loadingLabel={t('publicLinks.loadingSharing')} query={read}>
      {() => read.data ? <DocumentPublicLinkControls contacts={contacts} error={error} kind={kind} onChange={onChange}
        organization={organization.data?.name} pending={create.isPending || revoke.isPending} read={read.data}
        sharer={people?.find(person => person.id === read.data?.link?.createdByUserId)?.displayName ?? null} /> : null}
    </QueryState>
  </div>
}
