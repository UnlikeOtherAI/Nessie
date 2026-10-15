import type { CommsContactIdentity } from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useAssignmentBusinesses, useAssignContactIdentity, type AssignmentTarget } from
  '../../../../facades/comms-contacts/assignment'
import { useCustomerAuthorities, useCustomers } from '../../../../facades/comms-crm/hooks'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { Dialog } from '../../../shared/Dialog'
import { Input } from '../../../shared/FormControls'
import { Row, RowList } from '../../../shared/RowList'
import { CreateCrmRecordDialog } from '../crm-records/CreateCrmRecordDialog'
import type { ReviewContact } from './merge-review'

type Choice = AssignmentTarget & { label: string; detail?: string }
type Snapshot = { identityId: string; revision: number; target: AssignmentTarget | null }

const guardTarget = (identity: CommsContactIdentity): AssignmentTarget | null => {
  if (!identity.assignment) return null
  const { kind, provider, recordId } = identity.assignment
  return { kind, provider, recordId }
}

/** One observed address or number, with an explicit person or business choice. */
export const AssignmentDialog = ({ contact, identityId, onAssigned, onClose }: {
  contact: ReviewContact
  identityId: string | null
  onAssigned: (contactId: string) => void
  onClose: () => void
}) => {
  const { t } = useTranslation('commsCrm')
  const { t: commonT } = useTranslation('common')
  const { me } = useAuthSession()
  const authorities = useCustomerAuthorities()
  const authority = authorities.data?.authorities.find((row) => row.teamId === contact.teamId)
  const inSelectedTeam = me?.context.teamId === contact.teamId
  const [activeId, setActiveId] = useState(identityId ?? (contact.identities.length === 1 ? contact.identities[0]!.id : ''))
  const active = contact.identities.find((row) => row.id === activeId)
  const [snapshot, setSnapshot] = useState<Snapshot | null>(() => active ? {
    identityId: active.id, revision: contact.revision, target: guardTarget(active),
  } : null)
  const [draft, setDraft] = useState('')
  const [query, setQuery] = useState('')
  const [choice, setChoice] = useState<Choice | null | undefined>(undefined)
  const [creating, setCreating] = useState<'contacts' | 'businesses' | null>(null)
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const [highlighted, setHighlighted] = useState(0)
  const requestId = useRef(crypto.randomUUID())
  const errorRef = useRef<HTMLParagraphElement>(null)
  const assign = useAssignContactIdentity(contact.id, activeId)
  const people = useCustomers(contact.teamId, query, Boolean(active && authority && query && inSelectedTeam))
  const businesses = useAssignmentBusinesses(contact.teamId, query,
    Boolean(active && authority && inSelectedTeam))
  const personRows = people.data?.pages.flatMap((page) => page.records) ?? []
  const businessRows = businesses.data?.pages.flatMap((page) => page.records) ?? []
  const suggested: Choice[] = contact.suggestions.flatMap((suggestion) =>
    suggestion.kind === 'link' && suggestion.record ? [{
      kind: 'person' as const,
      provider: suggestion.record.key.provider,
      recordId: suggestion.record.key.recordId,
      label: suggestion.record.displayName,
      detail: t('assignment.suggested'),
    }] : [])
  const options: Choice[] = [
    ...(query ? [] : suggested),
    ...personRows.map((row) => ({ kind: 'person' as const, provider: row.key.provider,
      recordId: row.key.recordId, label: row.displayName, detail: row.companyLabel ?? undefined })),
    ...businessRows.map((row) => ({ kind: 'business' as const, provider: row.provider,
      recordId: row.id, label: row.displayName })),
  ]

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(draft.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [draft])
  useEffect(() => {
    if (error) errorRef.current?.focus()
  }, [error])

  const chooseIdentity = (identity: CommsContactIdentity) => {
    setActiveId(identity.id)
    setSnapshot({ identityId: identity.id, revision: contact.revision, target: guardTarget(identity) })
    setChoice(undefined)
    setError('')
    setStale(false)
  }
  const choose = (target: Choice | null) => {
    setChoice(target)
    setError('')
    setStale(false)
    requestId.current = crypto.randomUUID()
  }
  const save = async () => {
    if (!snapshot || choice === undefined || !active || !inSelectedTeam) return
    setError('')
    try {
      const result = await assign.mutateAsync({
        requestId: requestId.current,
        expectedRevision: snapshot.revision,
        expectedTarget: snapshot.target,
        target: choice ? { kind: choice.kind, provider: choice.provider, recordId: choice.recordId } : null,
      })
      onAssigned(result.contactId)
      onClose()
    } catch (cause) {
      const changed = cause instanceof ApiClientError && cause.status === 409
      setStale(changed)
      setError(t(changed
        ? 'assignment.changedElsewhere' : 'assignment.saveFailed'))
    }
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setHighlighted((index) => Math.max(0, Math.min(options.length - 1, index + 1)))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setHighlighted((index) => Math.max(0, index - 1))
    } else if (event.key === 'Enter' && options[highlighted]) {
      event.preventDefault()
      choose(options[highlighted])
    }
  }

  if (creating) return (
    <CreateCrmRecordDialog
      kind={creating}
      onClose={() => setCreating(null)}
      onCreated={(id, scope, name) => {
        choose({ kind: creating === 'contacts' ? 'person' : 'business',
          provider: scope.provider, recordId: id, label: name || t('assignment.newRecord') })
        setCreating(null)
      }}
      scope={authority ? { kind: creating, provider: authority.provider, teamId: contact.teamId } : undefined}
    />
  )

  return (
    <Dialog onClose={onClose} open size="lg" title={t('assignment.title')} dismissDisabled={assign.isPending}>
      <div className="grid gap-4 pt-3">
        {!active ? (
          <RowList label={t('assignment.chooseAddress')}>
            {contact.identities.map((identity) => (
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
                    ? t(active.assignment.kind === 'business'
                      ? 'assignment.currentBusiness' : 'assignment.currentPerson',
                    { name: active.assignment.label }) : t(`assignment.${active.assignment.status}`)}
                </p>
              ) : null}
            </div>
            {!inSelectedTeam ? (
              <p className="text-sm text-[color:var(--danger-text)]">{t('assignment.switchTeam')}</p>
            ) : !authority ? (
              <p className="text-sm text-[color:var(--tx2)]">
                {t('link.noAuthority')} <Link to="/comms/crm-settings">{t('link.setUp')}</Link>
              </p>
            ) : choice !== undefined ? (
              <div className="grid gap-3">
                <p className="text-sm text-[color:var(--tx)]">
                  {choice ? t('assignment.review', { address: active.senderKey, name: choice.label })
                    : t('assignment.reviewClear', { address: active.senderKey })}
                </p>
                {contact.identities.length > 1 ? (
                  <p className="text-sm text-[color:var(--tx2)]">{t('assignment.othersStay')}</p>
                ) : null}
                {error ? <p className="text-sm text-[color:var(--danger-text)]" ref={errorRef}
                  role="alert" tabIndex={-1}>{error}</p> : null}
                <div className="flex flex-wrap gap-2">
                  {stale ? <button className="admin-button admin-button-primary" onClick={onClose} type="button">
                    {commonT('close')}
                  </button> : <>
                    <button className="admin-button admin-button-primary" disabled={assign.isPending}
                      onClick={() => void save()} type="button">
                      {choice ? t('assignment.confirm', { name: choice.label }) : t('assignment.clearConfirm')}
                    </button>
                    <button className="admin-button admin-button-secondary" disabled={assign.isPending}
                      onClick={() => setChoice(undefined)} type="button">{t('assignment.back')}</button>
                  </>}
                </div>
              </div>
            ) : (
              <>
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
                    {people.isPending || businesses.isPending ? (
                      <p className="text-sm text-[color:var(--tx2)]">{t('assignment.searching')}</p>
                    ) : null}
                    {people.isError ? <p role="alert">{t('assignment.peopleFailed')}</p> : null}
                    {businesses.isError ? <p role="alert">{t('assignment.businessesFailed')}</p> : null}
                    {options.map((option, index) => (
                      <button className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left hover:bg-[color:var(--overlay-weak)]"
                        id={`assignment-option-${index}`} key={`${option.kind}:${option.recordId}`}
                        onClick={() => choose(option)} role="option" aria-selected={index === highlighted} type="button">
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{option.label}</span>
                          {option.detail ? <span className="block truncate text-xs text-[color:var(--tx3)]">
                            {option.detail}
                          </span> : null}
                        </span>
                        <span className="shrink-0 text-xs text-[color:var(--tx3)]">
                          {t(option.kind === 'person' ? 'assignment.person' : 'assignment.business')}
                        </span>
                      </button>
                    ))}
                    {!options.length && !people.isPending && !businesses.isPending
                      && !people.isError && !businesses.isError ? (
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
                  </div>
                ) : <p className="text-sm text-[color:var(--tx2)]">{t('assignment.hint')}</p>}
                <div className="flex flex-wrap gap-2 border-t border-[color:var(--sep)] pt-3">
                  <button className="admin-button admin-button-secondary" onClick={() => setCreating('contacts')}
                    type="button">{t('assignment.addPerson')}</button>
                  <button className="admin-button admin-button-secondary" onClick={() => setCreating('businesses')}
                    type="button">{t('assignment.addBusiness')}</button>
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
