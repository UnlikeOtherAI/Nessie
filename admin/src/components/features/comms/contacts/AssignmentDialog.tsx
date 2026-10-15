import type { CommsContactIdentity } from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useAssignmentBusinesses, useAssignmentLocations, useAssignContactIdentity,
  type AssignmentTarget } from
  '../../../../facades/comms-contacts/assignment'
import { useContact } from '../../../../facades/comms-contacts/hooks'
import { useCustomerAuthorities, useCustomers } from '../../../../facades/comms-crm/hooks'
import { useCrmCatalog } from '../../../../facades/comms-crm/profiles'
import { crmRecordPath } from '../../../../facades/comms-crm/records'
import { Dialog } from '../../../shared/Dialog'
import { Input } from '../../../shared/FormControls'
import { Row, RowList } from '../../../shared/RowList'
import { CreateCrmRecordDialog } from '../crm-records/CreateCrmRecordDialog'
import type { ReviewContact } from './merge-review'

type Choice = AssignmentTarget & { label: string; detail?: string }
type Snapshot = { identityId: string; revision: number; target: AssignmentTarget | null }

const guardTarget = (identity: CommsContactIdentity): AssignmentTarget | null => {
  if (!identity.assignment) return null
  const { kind, provider, objectId, recordId } = identity.assignment
  return { kind, provider, objectId, recordId }
}

const sameTarget = (left: AssignmentTarget | null, right: AssignmentTarget | null) =>
  left === null || right === null ? left === right
    : left.kind === right.kind && left.provider === right.provider
      && left.objectId === right.objectId && left.recordId === right.recordId

/** One observed address or number, with an explicit person or business choice. */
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
  const locationObjectId = catalog.data?.mapping?.objects.location
  const [activeId, setActiveId] = useState(identityId ?? (contact.identities.length === 1 ? contact.identities[0]!.id : ''))
  const active = current.identities.find((row) => row.id === activeId)
  const [snapshot, setSnapshot] = useState<Snapshot | null>(() => active ? {
    identityId: active.id, revision: contact.revision, target: guardTarget(active),
  } : null)
  const [draft, setDraft] = useState('')
  const [query, setQuery] = useState('')
  const [choice, setChoice] = useState<Choice | null | undefined>(undefined)
  const [creating, setCreating] = useState<'contacts' | 'businesses' | 'objects' | null>(null)
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const [highlighted, setHighlighted] = useState(0)
  const requestId = useRef(crypto.randomUUID())
  const errorRef = useRef<HTMLParagraphElement>(null)
  const assign = useAssignContactIdentity(contact.id, activeId)
  const people = useCustomers(contact.teamId, query, Boolean(active && authority && personObjectId && query))
  const businesses = useAssignmentBusinesses(contact.teamId, query,
    Boolean(active && authority))
  const locations = useAssignmentLocations(contact.teamId, locationObjectId ?? '', query,
    Boolean(active && authority))
  const personRows = people.data?.pages.flatMap((page) => page.records) ?? []
  const businessRows = businesses.data?.pages.flatMap((page) => page.records) ?? []
  const locationRows = locations.data?.pages.flatMap((page) => page.records) ?? []
  const suggested: Choice[] = current.suggestions.flatMap((suggestion) =>
    suggestion.kind === 'link' && suggestion.record && personObjectId ? [{
      kind: 'person' as const,
      provider: suggestion.record.key.provider,
      objectId: personObjectId,
      recordId: suggestion.record.key.recordId,
      label: suggestion.record.displayName,
      detail: t('assignment.suggested'),
    }] : [])
  const options: Choice[] = [
    ...(query ? [] : suggested),
    ...personRows.flatMap((row) => personObjectId ? [{ kind: 'person' as const,
      provider: row.key.provider, objectId: personObjectId,
      recordId: row.key.recordId, label: row.displayName, detail: row.companyLabel ?? undefined }] : []),
    ...businessRows.map((row) => ({ kind: 'business' as const, provider: row.provider,
      objectId: row.objectId, recordId: row.id, label: row.displayName })),
    ...locationRows.map((row) => ({ kind: 'location' as const, provider: row.provider,
      objectId: row.objectId, recordId: row.id, label: row.displayName })),
  ]
  const changed = Boolean(snapshot && (snapshot.revision !== current.revision
    || !sameTarget(snapshot.target, active ? guardTarget(active) : null)))
  const needsReview = stale || changed

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(draft.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [draft])
  useEffect(() => {
    if (error) errorRef.current?.focus()
  }, [error])

  const chooseIdentity = (identity: CommsContactIdentity) => {
    setActiveId(identity.id)
    setSnapshot({ identityId: identity.id, revision: current.revision, target: guardTarget(identity) })
    setChoice(undefined)
    setError('')
    setStale(false)
  }
  const choose = (target: Choice | null) => {
    setChoice(target)
    setError('')
    requestId.current = crypto.randomUUID()
  }
  const reviewLatest = () => {
    if (!active) return
    setSnapshot({ identityId: active.id, revision: current.revision, target: guardTarget(active) })
    setStale(false)
    setError('')
    requestId.current = crypto.randomUUID()
  }
  const save = async () => {
    if (!snapshot || choice === undefined || !active || needsReview) return
    setError('')
    try {
      const result = await assign.mutateAsync({
        requestId: requestId.current,
        expectedRevision: snapshot.revision,
        expectedTarget: snapshot.target,
        target: choice ? { kind: choice.kind, provider: choice.provider,
          objectId: choice.objectId, recordId: choice.recordId } : null,
      })
      onAssigned(result.contactId)
      onClose()
    } catch (cause) {
      const code = cause instanceof ApiClientError ? cause.code : undefined
      if (cause instanceof ApiClientError && (cause.status === 409 || cause.status === 404)) {
        setStale(true)
        await latest.refetch()
      }
      if (code === 'CRM_AUTHORITY_CHANGED' || code === 'CRM_UNAVAILABLE') setChoice(undefined)
      setError(t(code === 'CONTACT_FORBIDDEN' || cause instanceof ApiClientError && cause.status === 403
        ? 'assignment.permissionsChanged'
        : code === 'CRM_AUTHORITY_CHANGED' || code === 'CRM_UNAVAILABLE'
          ? 'assignment.authorityChanged'
          : code === 'CONTACT_MERGED' || cause instanceof ApiClientError && cause.status === 404
            ? 'assignment.contactGone'
            : cause instanceof ApiClientError && cause.status === 409
              ? 'assignment.changedElsewhere' : 'assignment.saveFailed'))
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
      choose(options[highlighted])
    }
  }

  useEffect(() => { setHighlighted(0) }, [query, people.data, businesses.data, locations.data])

  if (creating) return (
    <CreateCrmRecordDialog
      kind={creating}
      onClose={() => setCreating(null)}
      onCreated={(id, scope, name) => {
        choose({ kind: creating === 'contacts' ? 'person' : creating === 'businesses' ? 'business' : 'location',
          provider: scope.provider, objectId: scope.objectId ?? '',
          recordId: id, label: name || t('assignment.newRecord') })
        setCreating(null)
      }}
      role={creating === 'objects' ? 'location' : undefined}
      scope={authority ? { kind: creating, provider: authority.provider, teamId: contact.teamId,
        ...(creating === 'objects' ? { objectId: locationObjectId } : {}) } : undefined}
    />
  )

  return (
    <Dialog onClose={onClose} open size="lg" title={t('assignment.title')} dismissDisabled={assign.isPending}>
      <div className="grid gap-4 pt-3">
        {latest.data?.status === 'merged' ? (
          <p className="text-sm text-[color:var(--tx2)]">{t('assignment.contactGone')}</p>
        ) : !active && activeId ? (
          <div className="grid gap-2">
            <p className="text-sm text-[color:var(--tx2)]">{t('assignment.identityMoved')}</p>
            <button className="admin-button admin-button-secondary justify-self-start" type="button"
              onClick={() => setActiveId('')}>{t('assignment.chooseAddress')}</button>
          </div>
        ) : !active ? (
          <RowList label={t('assignment.chooseAddress')}>
            {current.identities.map((identity) => (
              <Row key={identity.id} onClick={() => chooseIdentity(identity)}
                title={identity.senderKey} subtitle={identity.senderLabel ?? undefined} />
            ))}
          </RowList>
        ) : (
          <>
            <div className="grid gap-1">
              <div className="text-sm font-semibold text-[color:var(--tx)]">{active.senderKey}</div>
              <p className="text-sm text-[color:var(--tx2)]">{t('assignment.exactAddress')}</p>
              {active.assignment ? (
                <p className="text-sm text-[color:var(--tx2)]">
                  {active.assignment.status === 'ready' && active.assignment.label
                    ? <Link className="text-[color:var(--lnk)] hover:underline" to={crmRecordPath({
                      kind: active.assignment.kind === 'person' ? 'contacts'
                        : active.assignment.kind === 'business' ? 'businesses' : 'objects',
                      provider: active.assignment.provider, teamId: contact.teamId,
                      objectId: active.assignment.objectId,
                    }, active.assignment.recordId)}>
                      {t(active.assignment.kind === 'business' ? 'assignment.currentBusiness'
                        : active.assignment.kind === 'location' ? 'assignment.currentLocation'
                          : 'assignment.currentPerson', { name: active.assignment.label })}
                    </Link> : t(`assignment.${active.assignment.status}`)}
                </p>
              ) : null}
            </div>
            {authorities.isPending ? (
              <p className="text-sm text-[color:var(--tx2)]">{t('assignment.loadingCrm')}</p>
            ) : authorities.isError ? (
              <div className="flex items-center gap-2" role="alert">
                <span>{t('assignment.crmFailed')}</span>
                <button className="admin-button admin-button-secondary admin-button-compact" type="button"
                  onClick={() => void authorities.refetch()}>{t('contact.retry')}</button>
              </div>
            ) : !authority ? (
              <p className="text-sm text-[color:var(--tx2)]">
                {t('link.noAuthority')} <Link to="/comms/crm-settings">{t('link.setUp')}</Link>
              </p>
            ) : catalog.isPending ? (
              <p className="text-sm text-[color:var(--tx2)]">{t('assignment.loadingCrm')}</p>
            ) : catalog.isError ? (
              <div className="flex items-center gap-2" role="alert">
                <span>{t('assignment.crmFailed')}</span>
                <button className="admin-button admin-button-secondary admin-button-compact" type="button"
                  onClick={() => void catalog.refetch()}>{t('contact.retry')}</button>
              </div>
            ) : choice !== undefined ? (
              <div className="grid gap-3">
                <p className="text-sm text-[color:var(--tx)]">
                  {choice ? t('assignment.review', { address: active.senderKey, name: choice.label })
                    : t('assignment.reviewClear', { address: active.senderKey })}
                </p>
                {needsReview ? (
                  <p className="text-sm text-[color:var(--tx2)]" role="status">
                    {t('assignment.changedElsewhere')}
                  </p>
                ) : null}
                {current.identities.length > 1 ? (
                  <p className="text-sm text-[color:var(--tx2)]">{t('assignment.othersStay')}</p>
                ) : null}
                {error ? <p className="text-sm text-[color:var(--danger-text)]" ref={errorRef}
                  role="alert" tabIndex={-1}>{error}</p> : null}
                <div className="flex flex-wrap gap-2">
                  {needsReview ? <button className="admin-button admin-button-primary"
                    onClick={reviewLatest} type="button">{t('assignment.reviewLatest')}</button> : <>
                    <button className="admin-button admin-button-primary" disabled={assign.isPending}
                      onClick={() => void save()} type="button">
                      {choice ? t('assignment.confirm', { name: choice.label }) : t('assignment.clearConfirm')}
                    </button>
                    <button className="admin-button admin-button-secondary" disabled={assign.isPending}
                      onClick={() => setChoice(undefined)} type="button">{t('assignment.back')}</button>
                  </>}
                  {current.identities.length > 1 ? (
                    <button className="admin-button admin-button-secondary" type="button"
                      onClick={() => { setChoice(undefined); setActiveId('') }}>
                      {t('assignment.chooseAddress')}
                    </button>
                  ) : null}
                </div>
              </div>
            ) : (
              <>
                {error ? <p className="text-sm text-[color:var(--danger-text)]" ref={errorRef}
                  role="alert" tabIndex={-1}>{error}</p> : null}
                <label className="grid gap-1 text-sm text-[color:var(--tx2)]">
                  <span>{t('assignment.search')}</span>
                  <Input autoComplete="off" aria-autocomplete="list" aria-controls="assignment-options"
                    aria-expanded={Boolean(query || suggested.length)}
                    aria-activedescendant={options[highlighted] ? `assignment-option-${highlighted}` : undefined}
                    onChange={(event) => { setDraft(event.target.value); setHighlighted(0) }}
                    onKeyDown={onKeyDown} role="combobox" type="search" value={draft} />
                </label>
                {query || suggested.length ? (
                  <div className="grid gap-3" id="assignment-options" role="listbox">
                    {query && (people.isPending || businesses.isPending
                      || Boolean(locationObjectId && locations.isPending)) ? (
                      <p className="text-sm text-[color:var(--tx2)]">{t('assignment.searching')}</p>
                    ) : null}
                    {people.isError || businesses.isError || locations.isError ? (
                      <div className="flex items-center gap-2" role="alert">
                        <span>{t('assignment.searchFailed')}</span>
                        <button className="admin-button admin-button-secondary admin-button-compact" type="button"
                          onClick={() => void Promise.all([people.refetch(), businesses.refetch(),
                            locations.refetch()])}>{t('contact.retry')}</button>
                      </div>
                    ) : null}
                    {options.map((option, index) => (
                      <button className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left hover:bg-[color:var(--overlay-weak)]"
                        id={`assignment-option-${index}`} key={`${option.kind}:${option.objectId}:${option.recordId}`}
                        onClick={() => choose(option)} role="option" aria-selected={index === highlighted} type="button">
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{option.label}</span>
                          {option.detail ? <span className="block truncate text-xs text-[color:var(--tx3)]">
                            {option.detail}
                          </span> : null}
                        </span>
                        <span className="shrink-0 text-xs text-[color:var(--tx3)]">
                          {t(option.kind === 'person' ? 'assignment.person'
                            : option.kind === 'business' ? 'assignment.business' : 'assignment.location')}
                        </span>
                      </button>
                    ))}
                    {!options.length && !people.isPending && !businesses.isPending
                      && !locations.isPending && !people.isError && !businesses.isError && !locations.isError ? (
                        <p className="text-sm text-[color:var(--tx2)]">{t('assignment.noResults')}</p>
                      ) : null}
                    {people.hasNextPage ? (
                      <button className="admin-button admin-button-secondary justify-self-start" type="button"
                        onClick={() => void people.fetchNextPage()}>{t('assignment.morePeople')}</button>
                    ) : null}
                    {businesses.hasNextPage ? (
                      <button className="admin-button admin-button-secondary justify-self-start" type="button"
                        onClick={() => void businesses.fetchNextPage()}>{t('assignment.moreBusinesses')}</button>
                    ) : null}
                    {locations.hasNextPage ? (
                      <button className="admin-button admin-button-secondary justify-self-start" type="button"
                        onClick={() => void locations.fetchNextPage()}>{t('assignment.moreLocations')}</button>
                    ) : null}
                  </div>
                ) : <p className="text-sm text-[color:var(--tx2)]">{t('assignment.hint')}</p>}
                <div className="flex flex-wrap gap-2 border-t border-[color:var(--sep)] pt-3">
                  <button className="admin-button admin-button-secondary" onClick={() => setCreating('contacts')}
                    type="button">{t('assignment.addPerson')}</button>
                  <button className="admin-button admin-button-secondary" onClick={() => setCreating('businesses')}
                    type="button">{t('assignment.addBusiness')}</button>
                  {locationObjectId ? (
                    <button className="admin-button admin-button-secondary" onClick={() => setCreating('objects')}
                      type="button">{t('assignment.addLocation')}</button>
                  ) : null}
                  {current.identities.length > 1 ? (
                    <button className="admin-button admin-button-secondary" type="button"
                      onClick={() => setActiveId('')}>{t('assignment.chooseAddress')}</button>
                  ) : null}
                  {snapshot?.target ? (
                    <button className="admin-button admin-button-secondary" onClick={() => choose(null)} type="button">
                      {t('assignment.clear')}
                    </button>
                  ) : null}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </Dialog>
  )
}
