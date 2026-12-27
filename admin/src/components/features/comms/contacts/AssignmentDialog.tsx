import { Skeleton } from '../../../primitives/Skeleton'
import type { CommsContactIdentity } from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { assignmentGuard, useAssignmentBusinesses, useAssignmentLocations, useAssignContactIdentity,
  type AssignmentTarget } from
  '../../../../facades/comms-contacts/assignment'
import { useContact } from '../../../../facades/comms-contacts/hooks'
import { useCustomerAuthorities, useCustomers } from '../../../../facades/comms-crm/hooks'
import { useCrmCatalog } from '../../../../facades/comms-crm/profiles'
import { Icon } from '../../../primitives/icons'
import { Dialog } from '../../../shared/Dialog'
import { Row, RowList } from '../../../shared/RowList'
import { CreateCrmRecordDialog } from '../crm-records/CreateCrmRecordDialog'
import { channelKey } from './contact-presentation'
import { identityLinkLabel } from './IdentityRow'
import type { ReviewContact } from './merge-review'
import { useContactQuery } from './useContactQuery'

type Choice = AssignmentTarget & { label: string; detail?: string; badge: string }
type Snapshot = { revision: number; target: AssignmentTarget | null }
type Creating = 'contacts' | 'businesses' | 'objects'

const KIND_OF: Record<Creating, AssignmentTarget['kind']> = {
  contacts: 'person', businesses: 'business', objects: 'location',
}

/**
 * Link one email or number to a CRM person, business or location
 * (docs/plans/2026-10-15-clients-ui-simplification.md §3). Pressing a result
 * is the decision: it links and closes. The write carries the contact's
 * revision and the address's link as they were when it was chosen, so a change
 * made meanwhile is refused and reloaded rather than overwritten.
 */
export const AssignmentDialog = ({ contact, identityId, onAssigned, onClose }: {
  contact: ReviewContact
  identityId: string | null
  onAssigned: (contactId: string) => void
  onClose: () => void
}) => {
  const { t } = useTranslation('commsCrm')
  const latest = useContact(contact.id)
  const current = latest.data?.status === 'ready' ? latest.data.contact : contact
  const authorities = useCustomerAuthorities()
  const authority = authorities.data?.authorities.find((row) => row.teamId === contact.teamId)
  const catalog = useCrmCatalog(authority ? { provider: authority.provider, teamId: contact.teamId } : null)
  const personObjectId = catalog.data?.mapping?.objects.person
    ?? (authority?.provider === 'deepcrm'
      ? catalog.data?.objects.find((object) => object.key === authority.objectType)?.id : null)
  const locationObjectId = catalog.data?.mapping?.objects.location
  const [activeId, setActiveId] = useState(identityId ?? (contact.identities.length === 1 ? contact.identities[0]!.id : ''))
  const active = current.identities.find((row) => row.id === activeId)
  const [snapshot, setSnapshot] = useState<Snapshot | null>(() => active ? {
    revision: contact.revision, target: assignmentGuard(active),
  } : null)
  const [draft, setDraft] = useState('')
  const { query, waiting } = useContactQuery(draft)
  const [creating, setCreating] = useState<Creating | null>(null)
  const [error, setError] = useState('')
  const [highlighted, setHighlighted] = useState(0)
  const errorRef = useRef<HTMLParagraphElement>(null)
  const assign = useAssignContactIdentity(contact.id, activeId)
  const searching = Boolean(active && authority && query)
  const people = useCustomers(contact.teamId, query, Boolean(searching && personObjectId))
  const businesses = useAssignmentBusinesses(contact.teamId, query, searching)
  const locations = useAssignmentLocations(contact.teamId, locationObjectId ?? '', query, searching)
  const suggested: Choice[] = waiting || query ? [] : current.suggestions.flatMap((suggestion) =>
    suggestion.kind === 'link' && suggestion.record && personObjectId ? [{
      kind: 'person' as const, provider: suggestion.record.key.provider, objectId: personObjectId,
      recordId: suggestion.record.key.recordId, label: suggestion.record.displayName,
      detail: suggestion.record.companyLabel, badge: t('assignment.suggested'),
    }] : [])
  const options: Choice[] = !searching ? suggested : [
    ...(people.data?.pages.flatMap((page) => page.records) ?? []).flatMap((row) => personObjectId ? [{
      kind: 'person' as const, provider: row.key.provider, objectId: personObjectId, recordId: row.key.recordId,
      label: row.displayName, detail: row.companyLabel, badge: t('assignment.person'),
    }] : []),
    ...(businesses.data?.pages.flatMap((page) => page.records) ?? []).map((row) => ({
      kind: 'business' as const, provider: row.provider, objectId: row.objectId, recordId: row.id,
      label: row.displayName, badge: t('assignment.business'),
    })),
    ...(locationObjectId ? locations.data?.pages.flatMap((page) => page.records) ?? [] : []).map((row) => ({
      kind: 'location' as const, provider: row.provider, objectId: row.objectId, recordId: row.id,
      label: row.displayName, badge: t('assignment.location'),
    })),
  ]
  const sources = searching ? [
    ...(personObjectId ? [people] : []), businesses, ...(locationObjectId ? [locations] : []),
  ] : []
  const pending = waiting || sources.some((source) => source.isPending)
  // A provider can refuse a directory inside a successful HTTP response.
  const failed = sources.filter((source) => source.isError
    || source.data?.pages.some((page) => page.scopes.some((scope) => scope.status !== 'ready')))

  useEffect(() => {
    if (error) errorRef.current?.focus()
  }, [error])
  useEffect(() => { setHighlighted(0) }, [query, people.data, businesses.data, locations.data])

  const chooseIdentity = (identity: CommsContactIdentity) => {
    setActiveId(identity.id)
    setSnapshot({ revision: current.revision, target: assignmentGuard(identity) })
    setError('')
  }
  const link = async (choice: AssignmentTarget) => {
    if (!snapshot || !active || assign.isPending) return
    setError('')
    try {
      const result = await assign.mutateAsync({
        requestId: crypto.randomUUID(),
        expectedRevision: snapshot.revision,
        expectedTarget: snapshot.target,
        target: { kind: choice.kind, provider: choice.provider, objectId: choice.objectId, recordId: choice.recordId },
      })
      onAssigned(result.contactId)
      onClose()
    } catch (cause) {
      const status = cause instanceof ApiClientError ? cause.status : undefined
      const code = cause instanceof ApiClientError ? cause.code : undefined
      setError(t(code === 'CONTACT_FORBIDDEN' || status === 403 ? 'assignment.permissionsChanged'
        : code === 'CRM_AUTHORITY_CHANGED' || code === 'CRM_UNAVAILABLE' ? 'assignment.authorityChanged'
          : code === 'CONTACT_MERGED' || status === 404 ? 'assignment.contactGone'
            : status === 409 ? 'assignment.changedElsewhere' : 'assignment.saveFailed'))
      if (status === 409 || status === 404) {
        // The next press is judged against what the contact holds now.
        const fresh = await latest.refetch()
        const contactNow = fresh.data?.status === 'ready' ? fresh.data.contact : null
        const identity = contactNow?.identities.find((row) => row.id === activeId)
        if (contactNow && identity) setSnapshot({ revision: contactNow.revision, target: assignmentGuard(identity) })
      }
    }
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setHighlighted((index) => options.length ? Math.min(options.length - 1, index + 1) : 0)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setHighlighted((index) => Math.max(0, index - 1))
    } else if (event.key === 'Enter' && options[highlighted]) {
      event.preventDefault()
      void link(options[highlighted])
    }
  }

  if (creating) return (
    <CreateCrmRecordDialog
      initialName={query}
      kind={creating}
      onClose={() => setCreating(null)}
      onCreated={(id, scope) => {
        setCreating(null)
        void link({ kind: KIND_OF[creating], provider: scope.provider, objectId: scope.objectId ?? '', recordId: id })
      }}
      role={creating === 'objects' ? 'location' : undefined}
      scope={authority ? { kind: creating, provider: authority.provider, teamId: contact.teamId,
        ...(creating === 'objects' ? { objectId: locationObjectId } : {}) } : undefined}
    />
  )

  const crmReady = authority && catalog.isSuccess
  return (
    <Dialog dismissDisabled={assign.isPending} onClose={onClose} open size="lg"
      title={active ? t('assignment.title', { address: channelKey(active) }) : t('assignment.chooseTitle')}>
      <div className="grid gap-3 pt-3">
        {latest.data?.status === 'merged' ? (
          <p className="text-sm text-[color:var(--tx2)]">{t('assignment.contactGone')}</p>
        ) : !active && activeId ? (
          <p className="text-sm text-[color:var(--tx2)]">{t('assignment.identityMoved')}</p>
        ) : !active ? (
          <RowList label={t('assignment.addresses')}>
            {current.identities.map((identity) => (
              <Row key={identity.id} onClick={() => chooseIdentity(identity)}
                title={channelKey(identity)} subtitle={identityLinkLabel(t, identity)} />
            ))}
          </RowList>
        ) : authorities.isPending || (authority && catalog.isPending) ? (
          <Skeleton label={t('assignment.loadingCrm')} variant="list" />
        ) : authorities.isError || catalog.isError ? (
          <div className="flex items-center gap-2" role="alert">
            <span>{t('assignment.crmFailed')}</span>
            <button className="admin-button admin-button-secondary admin-button-compact" type="button"
              onClick={() => void (authorities.isError ? authorities.refetch() : catalog.refetch())}>
              {t('contact.retry')}
            </button>
          </div>
        ) : !crmReady ? (
          <p className="text-sm text-[color:var(--tx2)]">
            {t('link.noAuthority')} <Link to="/admin/apps/deep-crm">{t('link.setUp')}</Link>
          </p>
        ) : (
          <>
            {error ? <p className="text-sm text-[color:var(--danger-text)]" ref={errorRef}
              role="alert" tabIndex={-1}>{error}</p> : null}
            <div className="relative text-sm">
              <span className="pointer-events-none absolute left-3 top-1/2 flex -translate-y-1/2 text-[color:var(--tx3)]">
                <Icon name="search" size="sm" />
              </span>
              <input aria-activedescendant={options[highlighted] ? `assignment-option-${highlighted}` : undefined}
                aria-autocomplete="list" aria-controls="assignment-options" aria-expanded={options.length > 0}
                aria-label={t('assignment.search')} autoComplete="off" className="admin-input admin-input-search"
                disabled={assign.isPending} onChange={(event) => { setDraft(event.target.value); setHighlighted(0) }}
                onKeyDown={onKeyDown} placeholder={t('assignment.search')} role="combobox" type="search"
                value={draft} />
            </div>
            <div className="grid gap-1" id="assignment-options" role="listbox" aria-label={t('assignment.search')}>
              {pending ? <p className="px-3 text-sm text-[color:var(--tx2)]">{t('assignment.searching')}</p> : null}
              {failed.length > 0 ? (
                <div className="flex items-center gap-2 px-3" role="alert">
                  <span>{t('assignment.searchFailed')}</span>
                  <button className="admin-button admin-button-secondary admin-button-compact" type="button"
                    onClick={() => void Promise.all(failed.map((source) => source.refetch()))}>
                    {t('contact.retry')}
                  </button>
                </div>
              ) : null}
              {options.map((option, index) => (
                <button aria-selected={index === highlighted}
                  className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left hover:bg-[color:var(--overlay-weak)] aria-selected:bg-[color:var(--overlay-weak)]"
                  disabled={assign.isPending} id={`assignment-option-${index}`}
                  key={`${option.badge}:${option.kind}:${option.objectId}:${option.recordId}`}
                  onClick={() => void link(option)} role="option" type="button">
                  <span className="min-w-0 truncate">
                    <span className="font-medium text-[color:var(--tx)]">{option.label}</span>
                    {option.detail ? <span className="text-[color:var(--tx3)]"> · {option.detail}</span> : null}
                  </span>
                  <span className="shrink-0 text-xs text-[color:var(--tx3)]">{option.badge}</span>
                </button>
              ))}
              {query && !options.length && !pending && !failed.length ? (
                <p className="px-3 text-sm text-[color:var(--tx2)]">{t('assignment.noResults')}</p>
              ) : null}
              {searching && personObjectId && people.hasNextPage ? (
                <button className="admin-button admin-button-secondary admin-button-compact justify-self-start"
                  onClick={() => void people.fetchNextPage()} type="button">{t('assignment.morePeople')}</button>
              ) : null}
              {searching && businesses.hasNextPage ? (
                <button className="admin-button admin-button-secondary admin-button-compact justify-self-start"
                  onClick={() => void businesses.fetchNextPage()} type="button">{t('assignment.moreBusinesses')}</button>
              ) : null}
              {searching && locationObjectId && locations.hasNextPage ? (
                <button className="admin-button admin-button-secondary admin-button-compact justify-self-start"
                  onClick={() => void locations.fetchNextPage()} type="button">{t('assignment.moreLocations')}</button>
              ) : null}
            </div>
            {query ? (
              <div className="flex flex-wrap gap-2 border-t border-[color:var(--sep)] pt-3">
                <button className="admin-button admin-button-secondary admin-button-compact" disabled={assign.isPending}
                  onClick={() => setCreating('contacts')} type="button">
                  <Icon name="plus" size="sm" />{t('assignment.newPerson', { name: query })}
                </button>
                <button className="admin-button admin-button-secondary admin-button-compact" disabled={assign.isPending}
                  onClick={() => setCreating('businesses')} type="button">
                  <Icon name="plus" size="sm" />{t('assignment.newBusiness', { name: query })}
                </button>
                {locationObjectId ? (
                  <button className="admin-button admin-button-secondary admin-button-compact" disabled={assign.isPending}
                    onClick={() => setCreating('objects')} type="button">
                    <Icon name="plus" size="sm" />{t('assignment.newLocation', { name: query })}
                  </button>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </div>
    </Dialog>
  )
}
