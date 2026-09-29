import { ApiClientError } from '@nessie/client-core'
import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'

import { useCreateCustomer, useCustomerAuthorities } from '../../../facades/comms-crm/hooks'
import { Notice } from '../../primitives/Notice'
import { Dialog } from '../../shared/Dialog'
import { FormField } from '../../shared/FormField'
import { Input, Select } from '../../shared/FormControls'
import { QueryState } from '../../shared/QueryState'

/** Creates in the selected team's CRM; no channel identity is manufactured. */
export const CreateCustomerDialog = ({ onClose, teamId: requestedTeam }: {
  onClose: () => void
  teamId: string
}) => {
  const { t } = useTranslation('commsCrm')
  const navigate = useNavigate()
  const authorities = useCustomerAuthorities()
  const create = useCreateCustomer()
  const nameRef = useRef<HTMLInputElement>(null)
  const submitted = useRef(false)
  const configured = (authorities.data?.teams ?? []).filter((team) =>
    authorities.data?.authorities.some((authority) => authority.teamId === team.id))
  const [chosenTeam, setTeam] = useState<string | null>(null)
  const teamId = chosenTeam ?? (configured.some((team) => team.id === requestedTeam)
    ? requestedTeam : configured.length === 1 ? configured[0]?.id ?? '' : '')
  const authority = authorities.data?.authorities.find((row) => row.teamId === teamId)
  const acceptsEmail = authority?.provider === 'hubspot' || Boolean(authority?.emailAttribute)
  const [displayName, setName] = useState('')
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const canConfigure = authorities.data?.teams.some((team) => team.canConfigure)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitted.current) return
    if (!authority || !displayName.trim()) {
      setError(t('create.required'))
      return
    }
    submitted.current = true
    setError('')
    try {
      const customer = await create.mutateAsync({
        teamId, displayName: displayName.trim(),
        ...(acceptsEmail && email.trim() ? { email: email.trim() } : {}),
      })
      onClose()
      const key = customer.key
      void navigate(`/comms/customers/${key.provider}/${encodeURIComponent(key.teamId)}/${encodeURIComponent(key.recordId)}`)
    } catch (failure) {
      setError(failure instanceof ApiClientError ? failure.message : t('create.failed'))
    } finally {
      submitted.current = false
    }
  }

  return (
    <Dialog dismissDisabled={create.isPending} initialFocusRef={nameRef}
      onClose={onClose} open title={t('create.title')}
    >
      <QueryState errorLabel={t('create.loadFailed')} loadingLabel={t('loading')} query={authorities}>
        {() => configured.length === 0 ? (
          <div className="grid gap-3 text-sm text-[color:var(--tx2)]">
            <p>{t('create.noCrm')}</p>
            {canConfigure ? <Link className="text-[color:var(--lnk)] hover:underline" onClick={onClose}
              to="/comms/crm-settings"
            >{t('create.configure')}</Link> : <p>{t('create.askAdmin')}</p>}
          </div>
        ) : (
          <form className="grid gap-4" onSubmit={(event) => void submit(event)}>
            <FormField label={t('create.team')} required>
              <Select disabled={create.isPending} onChange={(event) => {
                setTeam(event.target.value)
                setEmail('')
                setError('')
              }} required value={teamId}
              >
                <option value="">{t('create.chooseTeam')}</option>
                {configured.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
              </Select>
            </FormField>
            <FormField label={t('create.name')} required>
              <Input autoComplete="name" disabled={create.isPending} maxLength={200}
                onChange={(event) => { setName(event.target.value); setError('') }}
                ref={nameRef} required value={displayName}
              />
            </FormField>
            {acceptsEmail ? <FormField label={t('create.email')}>
              <Input autoComplete="email" disabled={create.isPending} maxLength={254}
                onChange={(event) => { setEmail(event.target.value); setError('') }} type="email" value={email}
              />
            </FormField> : null}
            {error ? <Notice role="alert" tone="danger">{error}</Notice> : null}
            <div className="flex justify-end gap-2">
              <button className="admin-button admin-button-secondary" disabled={create.isPending}
                onClick={onClose} type="button"
              >{t('create.cancel')}</button>
              <button className="admin-button admin-button-primary" disabled={create.isPending || !authority}
                type="submit"
              >{t(create.isPending ? 'create.pending' : 'create.submit')}</button>
            </div>
          </form>
        )}
      </QueryState>
    </Dialog>
  )
}
