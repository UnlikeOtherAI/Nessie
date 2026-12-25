import { useEffect, useId, useRef, useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { CrmDirectorySchema, type ClientTaskReference } from '@nessie/schemas'
import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { crmRecordPath, useCrmIdentity, useCrmRecordDetail } from '../../../facades/comms-crm/records'
import { commsCrmKeys } from '../../../facades/comms-crm/keys'
import { useApiQuery } from '../../../facades/shared/api-hooks'
import { withQueryParams } from '../../../lib/url'
import { Popover } from '../../overlays/Popover'
import { Input } from '../../shared/FormControls'

/** What a customer is called, read from the CRM that holds them; the calendar keeps only which record it is. */
export const useCustomerName = (
  reference: ClientTaskReference | null | undefined,
): { name: string | null; missing: boolean } => {
  const detail = useCrmRecordDetail(reference
    ? { kind: 'objects', provider: reference.provider, teamId: reference.teamId, objectId: reference.objectId } : null,
  reference?.recordId ?? '')
  return {
    name: detail.data?.record.displayName ?? null,
    missing: detail.error instanceof ApiClientError && detail.error.status === 404,
  }
}

export const customerPath = (reference: ClientTaskReference): string => crmRecordPath(
  { kind: 'objects', provider: reference.provider, teamId: reference.teamId, objectId: reference.objectId }, reference.recordId)

/** A customer something is for, opening their record. */
export const CustomerLink = ({ reference }: { reference: ClientTaskReference }) => {
  const { t } = useTranslation('calendarPlan')
  const { name, missing } = useCustomerName(reference)
  return missing ? <span>{t('customer.gone')}</span> : <Link to={customerPath(reference)}>{name ?? t('customer.one')}</Link>
}

const useCustomerSearch = (kind: 'businesses' | 'contacts', query: string, enabled: boolean) => {
  const identity = useCrmIdentity()
  return useApiQuery({
    enabled, keepPrevious: true, schema: CrmDirectorySchema, staleTime: 30_000,
    path: withQueryParams(`/api/v1/comms/crm-records/${kind}`, { query, limit: 8 }),
    queryKey: commsCrmKeys.recordDirectoryScope(identity, kind, `calendar:${query}`),
  })
}

/** Find a customer, a company or a person, by name in the team's CRM. */
export const CustomerField = ({ id, value, onChange }: {
  id: string; value: ClientTaskReference | null; onChange: (value: ClientTaskReference | null) => void
}) => {
  const { t } = useTranslation('calendarPlan')
  const [text, setText] = useState('')
  const [settled, setSettled] = useState('')
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLDivElement | null>(null)
  const list = useId()
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(text.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [text])
  const asked = open && settled.length >= 2
  const companies = useCustomerSearch('businesses', settled, asked)
  const persons = useCustomerSearch('contacts', settled, asked)
  const { name } = useCustomerName(value)
  if (value) {
    return (
      <span className="cal-chip">{name ?? t('customer.one')}
        <button aria-label={t('remove')} className="cal-chip-remove" onClick={() => onChange(null)} type="button">
          <X aria-hidden="true" size={12} strokeWidth={2.4} />
        </button>
      </span>
    )
  }
  const found = asked ? [...companies.data?.records ?? [], ...persons.data?.records ?? []] : []
  const reading = asked && (companies.isLoading || persons.isLoading)
  return (
    <div ref={anchor}>
      <Input aria-controls={list} aria-expanded={asked} autoComplete="off" id={id} onChange={(event) => { setText(event.target.value); setOpen(true) }}
        placeholder={t('customer.find')} role="combobox" value={text} />
      <Popover anchorRef={anchor} className="cal-picks" id={list} label={t('customer.find')} matchAnchorWidth onClose={() => setOpen(false)} open={asked}
        role="listbox">
        {found.length === 0 ? <p className="cal-empty">{t(reading ? 'loading' : 'customer.none')}</p> : found.map((record) => (
          <button aria-selected={false} className="cal-pick" key={`${record.objectId}:${record.id}`} role="option" type="button"
            onClick={() => {
              onChange({
                provider: record.provider, teamId: record.teamId, objectId: record.objectId, recordId: record.id,
              })
              setText('')
              setOpen(false)
            }}>{record.displayName}</button>
        ))}
      </Popover>
    </div>
  )
}
