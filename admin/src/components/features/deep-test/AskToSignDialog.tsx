import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { UserRecord } from '../../../lib/api-client'
import type { Recipient } from '../../../lib/channel-compose-recipients'
import { Button } from '../../primitives/Button'
import { Dialog } from '../../shared/Dialog'
import { FormActions, FormError } from '../../shared/FormActions'
import { RecipientBar } from '../../shared/RecipientBar'

type AskToSignDialogProps = {
  onAsk: (userId: string) => Promise<boolean>
  onClose: () => void
  open: boolean
  organisation: string
  users: UserRecord[]
}

/**
 * Hands the agreement to the person who can sign for the organisation. Most
 * people who want a review are not that person, so the second step offers
 * this beside "Read and sign" rather than leaving them stuck on it.
 */
export const AskToSignDialog = ({ onAsk, onClose, open, organisation, users }: AskToSignDialogProps) => {
  const { t } = useTranslation('deepTest')
  const [people, setPeople] = useState<Recipient[]>([])
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const chosen = people[0]
  const ask = async () => {
    if (!chosen) return
    setBusy(true)
    setFailed(false)
    try {
      if (await onAsk(chosen.id)) onClose()
      else setFailed(true)
    } finally { setBusy(false) }
  }
  return (
    <Dialog description={t('ask.text', { organisation })} dismissDisabled={busy} onClose={onClose} open={open}
      title={t('ask.title')}>
      <div className="grid gap-4" data-testid="deep-test-ask-dialog">
        <RecipientBar agents={[]} disabled={busy} label={t('ask.person')} onChange={setPeople} placeholder={t('ask.search')}
          recipients={people} single token={null} users={users} />
        <p className="text-sm text-[color:var(--tx2)]">{t('ask.next')}</p>
        <FormError>{failed ? t('ask.failed') : null}</FormError>
        <FormActions wrap>
          <Button disabled={busy} onClick={onClose}>{t('cancel')}</Button>
          <Button disabled={!chosen} loading={busy} onClick={() => void ask()} variant="primary">{t('ask.action')}</Button>
        </FormActions>
      </div>
    </Dialog>
  )
}
