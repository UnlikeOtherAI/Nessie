import { useRef, useState } from 'react'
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
  const [draft, setDraft] = useState<Details | null>(null)
  const revision = useRef<number | null>(null)
  const [editing, setEditing] = useState(false)
  const [release, setRelease] = useState(false)
  const action = useSmsAction()
  const settings = useSmsAction()
  const cache = useQueryClient()
  // The number as the server last answered: a save waits for the read its own save prompted, so the next one
  // carries the revision that save made.
  const live = () => cache.getQueryData<{ numbers: SmsNumber[] }>(smsKeys.directory())?.numbers
    .find((row) => row.id === number.id) ?? number
  const autosave = useAutosave<{ details: Details }>(async ({ details }) => {
    const current = live()
    // A retry belongs to the version the person edited, even if a poll has since seen a newer one.
    revision.current ??= current.revision
    await settings.mutateAsync({ path: 'numbers/' + number.id + '/settings', body: {
      name: (details.name ?? shown(current)).trim() || current.number,
      description: details.description ?? current.description, teamId: current.teamId, revision: revision.current } })
    revision.current = null
    setDraft(latest => latest === details ? null : latest)
  }, (_patch, error): void => {
    if (!(error instanceof ApiClientError && error.code === 'REVISION_CHANGED')) return
    // useSmsAction already refreshes the directory on refusal. Nothing based on the old
    // version may survive as a delayed save or a retry after the dialog reopens.
    autosave.clearPending()
    revision.current = null
    setDraft(null)
  })
  const conflict = autosave.error instanceof ApiClientError && autosave.error.code === 'REVISION_CHANGED'
  const change = (patch: Details) => {
    revision.current ??= number.revision
    const details = { ...draft, ...patch }
    setDraft(details)
    autosave.saveAfterRest({ details })
  }
  const [releaseKey] = useState(() => crypto.randomUUID())
  const busy = action.isPending || Boolean(number.operation
    && ['pending', 'dispatching', 'uncertain', 'reserved', 'awaiting_payment',
      'acquisition_billing_pending', 'released_billing_pending', 'payment_cancellation_pending'].includes(number.operation.state))

  const edit = () => {
    if (!number.canManage || busy) return
    setEditing(true)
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

  return { t, i18n, name: draft?.name ?? shown(number), description: draft?.description ?? number.description,
    editing, setEditing, release, setRelease, conflict, action, autosave, change, busy, edit, pause, remove }
}
