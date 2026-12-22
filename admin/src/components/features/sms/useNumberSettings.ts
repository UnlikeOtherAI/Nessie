import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { useAutosave } from '../../../hooks/useAutosave'
import { smsKeys } from '../../../facades/sms/keys'
import { useSmsAction } from '../../../facades/sms/hooks'
import type { SmsNumber } from '../../../facades/sms/contracts'

import { useTranslation } from 'react-i18next'

type Details = { name?: string; description?: string }

export function useNumberSettings(number: SmsNumber) {
  const { t, i18n } = useTranslation('sms')
  const shown = (row: Pick<SmsNumber, 'name' | 'number'>) => row.name === row.number ? '' : row.name
  const [name, setName] = useState(shown(number))
  const [description, setDescription] = useState(number.description)
  const [editing, setEditing] = useState(false)
  const [release, setRelease] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [revision, reset] = useState(0)
  const action = useSmsAction()
  const settings = useSmsAction()
  const cache = useQueryClient()
  // The number as the server last answered: a save waits for the read its own save prompted, so the next one
  // carries the revision that save made.
  const live = () => cache.getQueryData<{ numbers: SmsNumber[] }>(smsKeys.directory())?.numbers
    .find((row) => row.id === number.id) ?? number
  const autosave = useAutosave<Details>(async (patch) => {
    const current = live()
    await settings.mutateAsync({ path: 'numbers/' + number.id + '/settings', body: {
      name: (patch.name ?? shown(current)).trim() || current.number,
      description: patch.description ?? current.description, teamId: current.teamId, revision: current.revision } })
  }, (_patch, error) => {
    if (!(error instanceof ApiClientError && error.code === 'REVISION_CHANGED')) return
    // Somebody else saved first: show what they saved, and say so.
    void cache.invalidateQueries({ queryKey: smsKeys.directory() }).then(() => {
      const current = live()
      setName(shown(current)); setDescription(current.description); setConflict(true); reset(value => value + 1)
    })
  })
  const change = (patch: Details) => { setConflict(false); autosave.saveAfterRest(patch) }
  const [releaseKey] = useState(() => crypto.randomUUID())
  const busy = action.isPending || Boolean(number.operation
    && ['pending', 'dispatching', 'uncertain', 'reserved', 'awaiting_payment',
      'acquisition_billing_pending', 'released_billing_pending', 'payment_cancellation_pending'].includes(number.operation.state))

  const edit = () => {
    if (!number.canManage || busy) return
    setName(shown(number)); setDescription(number.description); setConflict(false); setEditing(true)
  }
  const pause = () => {
    if (busy || !number.canManage || number.status === 'unacquired') return
    action.mutate({ path: 'numbers/' + number.id + '/pause',
      body: { paused: number.status !== 'paused', revision: number.revision } })
  }
  const remove = () => {
    if (busy || !release || !number.canManage || number.status === 'unacquired') return
    action.mutate({ path: 'numbers/' + number.id + '/release',
      body: { revision: number.revision, idempotencyKey: releaseKey } }, { onSuccess: () => setRelease(false) })
  }

  return { t, i18n, name, setName, description, setDescription, editing, setEditing, release, setRelease, conflict,
    action, autosave, change, busy, edit, pause, remove, revision }
}
