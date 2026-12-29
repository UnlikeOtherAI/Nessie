import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DownloadLinkOptions, EmailDownloadLink } from './DownloadLinkOptions'
import type { DocumentPublicLinkRead, DownloadPolicy } from '@nessie/schemas'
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
import { Disclosure } from '../../shared/Disclosure'
import { FormError } from '../../shared/FormActions'
import { QueryState } from '../../shared/QueryState'
import { SwitchRow } from '../../shared/SwitchRow'
import type { ShareSubjectKind } from './finder/sharing-copy'

export const publicLinkOpens = (read?: DocumentPublicLinkRead): boolean =>
  Boolean(read?.link && !read.blockedBy && read.link.download?.available !== false && read.link.download?.mode !== 'email')

/** A page made to be shown to anybody. Its public link is what a person opens Share for, so it comes first there. */
export const sharedAsWebPage = (kind: ShareSubjectKind | undefined, title: string | undefined): boolean =>
  kind === 'file' && /\.html?$/i.test(title ?? '')

export const DocumentPublicLinkControls = ({
  read, contacts, sharer, pending, error, onChange, organization, kind, onCreate,
}: {
  read: DocumentPublicLinkRead; contacts: readonly string[]; sharer: string | null
  pending: boolean; error: boolean; onChange: (checked: boolean) => void
  onCreate?: (policy: DownloadPolicy) => void
  organization?: string; kind?: ShareSubjectKind
}) => {
  const { t, i18n } = useTranslation('knowledgeContent')
  const [copy, setCopy] = useState<{ url: string; failed: boolean } | null>(null)
  const { link, blockedBy, canManage } = read
  const opens = Boolean(link && !blockedBy && link.download?.available !== false)
  const organizationName = organization ?? t('publicLinks.yourOrganization')
  const description = t(read.webPage ? 'publicLinks.webPage.anyoneDescription' : 'publicLinks.anyoneDescription',
    { organization: organizationName })
  const headline = t('publicLinks.blockedHeadline')
  const mayDownload = !link && !blockedBy && canManage && onCreate
  // A web page is there to be looked at, so its link comes first. Any other file is sent to be kept.
  const onlyDownloadOptions = mayDownload && !read.webPage && (read.downloadOnly || kind === 'file')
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
    {mayDownload && !read.webPage && <DownloadLinkOptions pending={pending} create={onCreate} />}
    {link?.download ? <div className="grid gap-1 text-sm">
        <strong>{t(`downloads.${link.download.mode}`)}</strong>
        {link.download.remaining !== null && <p>{t('downloads.remaining', { total: link.download.remaining })}</p>}
        {link.download.expiresAt && <p>{t('downloads.ends', { date: formatDateTime(link.download.expiresAt, i18n.language) })}</p>}
        {link.download.mode === 'email' && !link.download.expiresAt && <p>{t('downloads.hour')}</p>}
        {!link.download.available && <p>{t('publicLinks.unavailable')}</p>}
        {canManage && <button className="admin-button admin-button-secondary min-h-11 justify-self-start" type="button"
          disabled={pending} onClick={() => onChange(false)}>{t('publicLinks.stop')}</button>}
      </div> : onlyDownloadOptions ? null : showSwitch ? <SwitchRow checked={Boolean(link)} clickableRow
      description={description} disabled={pending}
      label={t(blockedBy ? 'publicLinks.keepLink' : 'publicLinks.anyone')} onChange={onChange} />
      : <div>
        <p className="text-sm font-medium">{t(opens ? 'publicLinks.anyone' : 'publicLinks.off')}</p>
        <p className="mt-0.5 text-xs text-[color:var(--tx3)]">{description}</p>
      </div>}
    {read.webPage && !blockedBy && !link?.download
      ? <Notice size="sm" tone="info">{t('publicLinks.webPage.visitorsSee')}</Notice> : null}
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
          <button className={`admin-button min-h-11 ${read.webPage && !link.download ? 'admin-button-primary'
            : 'admin-button-secondary'}`} disabled={pending} onClick={() => void copyLink(link.url)} type="button">{t('publicLinks.copy')}</button>
          {read.webPage && !link.download ? <a className="admin-button admin-button-secondary min-h-11" href={link.url}
            rel="noreferrer" target="_blank">{t('publicLinks.webPage.open')}</a> : null}
        </div>
        {link.download ? canManage && <EmailDownloadLink key={link.url} link={link} />
          : <p className="text-xs text-[color:var(--tx3)]">{t('publicLinks.revocationDescription')}</p>}
      </> : null}
      <p className="text-xs text-[color:var(--tx2)]">{t('publicLinks.sharedByOn', {
        name: sharer ?? t('publicLinks.unknownSharer'),
        date: formatDateTime(link.createdAt, i18n.language),
      })}</p>
      {copy?.url === link.url && opens ? <p className="text-sm" role="status">
        {t(copy.failed ? 'publicLinks.copyFailed' : 'publicLinks.copied')}
      </p> : null}
    </div> : null}
    {mayDownload && read.webPage ? <Disclosure label={t('publicLinks.webPage.download')}>
      <DownloadLinkOptions pending={pending} create={onCreate} />
    </Disclosure> : null}
    {!canManage ? <p className="text-xs text-[color:var(--tx3)]">{t('publicLinks.askEditor')}</p> : null}
    <FormError>{error ? t('publicLinks.saveFailed') : null}</FormError>
  </div>
}

export const DocumentPublicLinkSection = ({ first = false, pageId, kind, read }: {
  /** It opens the dialog, ahead of the people who have access. */
  first?: boolean
  pageId: string; kind?: ShareSubjectKind; read: ReturnType<typeof useDocumentPublicLink>
}) => {
  const { t } = useTranslation('knowledgeContent')
  const organization = useCurrentOrganization()
  const create = useCreateDocumentPublicLink()
  const revoke = useRevokeDocumentPublicLink()
  const { data: people } = useUsers(Boolean(read.data?.link))
  const contacts = useAdministratorContacts(read.data?.blockedBy === 'policy')
  const [error, setError] = useState(false)
  const onError = (cause: unknown) => { claimError(cause); setError(true) }
  const onChange = (checked: boolean) => {
    setError(false)
    if (checked) create.mutate({ pageId }, { onError })
    else revoke.mutate(pageId, { onError })
  }
  return <div className={`border-[color:var(--sep)] ${first ? 'border-b pb-4' : 'border-t pt-3'}`}>
    <QueryState errorLabel={t('publicLinks.loadFailed')} loadingLabel={t('publicLinks.loadingSharing')}
      query={read} retryLabel={t('publicLinks.retryLink')}>
      {() => read.data ? <DocumentPublicLinkControls contacts={contacts} error={error} kind={kind} onChange={onChange}
        onCreate={policy => { setError(false); create.mutate({ pageId, policy }, { onError }) }}
        organization={organization.data?.name} pending={create.isPending || revoke.isPending} read={read.data}
        sharer={people?.find(person => person.id === read.data?.link?.createdByUserId)?.displayName ?? null} /> : null}
    </QueryState>
  </div>
}
