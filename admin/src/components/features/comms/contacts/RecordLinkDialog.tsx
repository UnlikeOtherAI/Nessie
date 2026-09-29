import type { CommsCustomerKey, CommsCustomerSummary } from '@nessie/schemas'
import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useLinkContactRecord } from '../../../../facades/comms-contacts/hooks'
import { useCreateCustomer, useCustomerAuthorities, useCustomers } from '../../../../facades/comms-crm/hooks'
import { Pill } from '../../../primitives/Pill'
import { Dialog } from '../../../shared/Dialog'
import { EmptyState } from '../../../shared/EmptyState'
import { Input } from '../../../shared/FormControls'
import { QueryState } from '../../../shared/QueryState'
import { Row, RowList } from '../../../shared/RowList'
import { customerRecordSeed } from '../customer-avatar'
import { CustomerIdentityTile } from '../CustomerIdentityTile'
import { evidenceChips } from './contact-presentation'
import type { ReviewContact } from './merge-review'

const PROVIDER_KEYS = { deepcrm: 'settings.deepCrm', hubspot: 'settings.hubSpot' } as const
const SEARCH_DELAY_MS = 300

const recordKey = (key: CommsCustomerKey) => `${key.provider}:${key.teamId}:${key.recordId}`

/**
 * Link CRM record (surfaces.md §5): the contact's team CRM searched in place,
 * a suggested record pinned first with the evidence for it, and the create
 * form for a person the CRM does not hold yet. Linking closes the dialog; the
 * contact refreshes behind it.
 */
export const RecordLinkDialog = ({ contact, onClose, open }: {
  contact: ReviewContact | null
  onClose: () => void
  open: boolean
}) => {
  const { t } = useTranslation('commsCrm')
  const authorities = useCustomerAuthorities()
  const teamId = contact?.teamId ?? ''
  const authority = authorities.data?.authorities.find((row) => row.teamId === teamId)
  const canConfigure = authorities.data?.teams.find((team) => team.id === teamId)?.canConfigure ?? false
  const provider = authority ? t(PROVIDER_KEYS[authority.provider]) : ''
  const [draft, setDraft] = useState('')
  const [query, setQuery] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const records = useCustomers(teamId, query, open && Boolean(authority))
  const link = useLinkContactRecord(contact?.id ?? '')
  const create = useCreateCustomer()
  const pinned = (contact?.suggestions ?? []).flatMap((suggestion) =>
    suggestion.kind === 'link' && suggestion.record ? [{ suggestion, record: suggestion.record }] : [])
  const pinnedKeys = new Set(pinned.map(({ record }) => recordKey(record.key)))
  const found = (records.data?.pages.flatMap((page) => page.records) ?? [])
    .filter((record) => !pinnedKeys.has(recordKey(record.key)))
  const busy = link.isPending || create.isPending

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(draft.trim()), SEARCH_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [draft])

  const close = () => {
    setDraft('')
    setQuery('')
    setName('')
    setEmail('')
    setError('')
    onClose()
  }

  const linkRecord = async (key: CommsCustomerKey, suggestionId?: string) => {
    setError('')
    try {
      await link.mutateAsync({ key, ...(suggestionId ? { suggestionId } : {}) })
      close()
    } catch {
      setError(t('link.failed'))
    }
  }

  const createRecord = async (event: FormEvent) => {
    event.preventDefault()
    if (!teamId || !name.trim()) return
    setError('')
    try {
      const record = await create.mutateAsync({
        teamId, displayName: name.trim(), ...(email.trim() ? { email: email.trim() } : {}),
      })
      await linkRecord(record.key)
    } catch {
      setError(t('link.createFailed'))
    }
  }

  const recordRow = (record: CommsCustomerSummary, suggestionId?: string, chips?: string[]) => (
    <Row
      key={recordKey(record.key)}
      leading={<CustomerIdentityTile name={record.displayName} seed={customerRecordSeed(record.key)} size={30} />}
      subtitle={[record.companyLabel, record.lifecycle, record.emails[0] ?? record.phones[0]].filter(Boolean).join(' · ')}
      title={record.displayName}
      trailing={(
        <>
          {chips?.map((chip) => <Pill key={chip} size="sm" tone="info" uppercase={false}>{chip}</Pill>)}
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={busy}
            onClick={() => void linkRecord(record.key, suggestionId)}
            type="button"
          >
            {t('link.action')}
          </button>
        </>
      )}
    />
  )

  return (
    <Dialog
      description={authority ? t('link.description', { provider }) : undefined}
      dismissDisabled={busy}
      onClose={close}
      open={open}
      size="lg"
      title={t('link.title')}
    >
      <QueryState className="py-6" errorLabel={t('link.authorityFailed')} loadingLabel={t('link.loading')} query={authorities}>
        {() => !authority ? (
          <EmptyState action={canConfigure ? <Link to="/comms/crm-settings">{t('link.setUp')}</Link> : undefined}>
            {t('link.noAuthority')}
          </EmptyState>
        ) : (
          <div className="grid gap-4 pt-3">
            {pinned.length ? (
              <RowList label={t('link.suggestedRecords')}>
                {pinned.map(({ record, suggestion }) => recordRow(record, suggestion.id,
                  evidenceChips(suggestion.evidence).map((chip) => t(`suggestions.evidence.${chip.kind}`, { agent: '' }))))}
              </RowList>
            ) : null}
            <label className="grid gap-1 text-sm text-[color:var(--tx2)]">
              <span>{t('link.search', { provider })}</span>
              <Input autoComplete="off" onChange={(event) => setDraft(event.target.value)} type="search" value={draft} />
            </label>
            <QueryState
              className="py-4"
              emptyLabel={t('link.empty')}
              errorLabel={t('link.searchFailed', { provider })}
              isEmpty={found.length === 0}
              loadingLabel={t('link.searching', { provider })}
              query={records}
            >
              {() => (
                <div className="grid gap-2">
                  <RowList label={t('link.results')}>{found.map((record) => recordRow(record))}</RowList>
                  {records.hasNextPage ? (
                    <button
                      className="admin-button admin-button-secondary admin-button-compact justify-self-start"
                      disabled={records.isFetchingNextPage}
                      onClick={() => void records.fetchNextPage()}
                      type="button"
                    >
                      {t('link.more')}
                    </button>
                  ) : null}
                </div>
              )}
            </QueryState>
            <form className="grid gap-2 border-t border-[color:var(--sep)] pt-4" onSubmit={(event) => void createRecord(event)}>
              <h3 className="text-sm font-semibold text-[color:var(--tx)]">{t('link.createTitle', { provider })}</h3>
              <Input aria-label={t('link.name')} onChange={(event) => setName(event.target.value)}
                placeholder={t('link.name')} value={name} />
              <Input aria-label={t('link.email')} onChange={(event) => setEmail(event.target.value)}
                placeholder={t('link.email')} type="email" value={email} />
              <button className="admin-button admin-button-secondary justify-self-start" disabled={!name.trim() || busy} type="submit">
                {t('link.create')}
              </button>
            </form>
            {error ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
          </div>
        )}
      </QueryState>
    </Dialog>
  )
}
