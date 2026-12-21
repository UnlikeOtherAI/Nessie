import { useNumberOwner } from './useNumberOwner'
import { Skeleton } from '../../primitives/Skeleton'
import { useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { SmsNumber } from '../../../facades/sms/contracts'
import type { Recipient } from '../../../lib/channel-compose-recipients'
import { ContextMenu, type ContextMenuItem } from '../../overlays/ContextMenu'
import { useContextMenu } from '../../overlays/useContextMenu'
import { Section } from '../../shared/PageBody'
import { Dialog } from '../../shared/Dialog'
import { RecipientBar } from '../../shared/RecipientBar'
import { UserAvatar } from '../../shared/UserAvatar'
import { SmsError } from './SmsPage'
import { NumberScopePill } from './NumberScopePill'
import { smsErrorMessage } from '../../../facades/sms/error-message'

/** Team or one exclusive personal owner; changing scope clears both responder choices. */
export const NumberOwner = ({ number }: { number: SmsNumber }) => {
  const { t, roster, me, token, action, meInTeam, label, locked, people, setOwner } = useNumberOwner(number)
  const menu = useContextMenu()
  const trigger = useRef<HTMLButtonElement>(null)
  const [choosing, setChoosing] = useState(false)
  const [recipients, setRecipients] = useState<Recipient[]>([])
  const selected = people.find((person) => person.id === recipients[0]?.id)
  const items: ContextMenuItem[] = [
    { kind: 'item', id: 'team', label: t('numberTeamOwner'), onSelect: () => setOwner(null) },
    { kind: 'item', id: 'self', label: t('numberMyPersonal'),
      leading: meInTeam ? <UserAvatar displayName={meInTeam.displayName ?? me!.user.displayName}
        token={token} uoaSub={meInTeam.uoaSub} size={24} /> : undefined,
      disabled: locked || !meInTeam, disabledReason: locked ? t('numberRemoveOwnerFirst')
        : t('numberOwnerRosterUnavailable'), onSelect: () => setOwner(meInTeam?.uoaSub ?? null) },
    { kind: 'item', id: 'other', label: t('numberOtherPersonal'), disabled: locked || roster.isError,
      disabledReason: locked ? t('numberRemoveOwnerFirst') : t('numberOwnerRosterUnavailable'),
      onSelect: () => setChoosing(true) },
  ]
  return <>
    <Section title={t('numberOwner')}>
      {number.canManage ? <>
        <button ref={trigger} type="button" className="admin-input flex items-center justify-between gap-3 text-left"
          aria-label={t('numberOwner')} aria-haspopup="menu" aria-expanded={menu.anchor !== null}
          disabled={action.isPending} onClick={(event) => menu.openFor(event.currentTarget)}>
          <span>{label}</span><ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0" />
        </button>
        <ContextMenu anchor={menu.anchor} items={items} label={t('numberOwner')}
          onClose={menu.close} returnFocusRef={trigger} />
      </> : <NumberScopePill number={number} />}
      <SmsError error={action.error ? smsErrorMessage(action.error) : undefined} />
    </Section>
    <Dialog open={choosing} title={t('numberOtherPersonal')} onClose={() => {
      setChoosing(false); setRecipients([])
    }}>
      {roster.isPending ? <Skeleton label={t('loading')} variant="list" /> : roster.isError
        ? <p role="alert">{t('numberOwnerRosterUnavailable')}</p> : <div className="grid gap-4">
          <RecipientBar agents={[]} autoFocus closeAfterSelection label={t('numberOwner')}
            placeholder={t('numberSearchTeammate')} recipients={recipients} token={token} users={people}
            onChange={(next) => setRecipients(next.slice(-1))} />
          <button type="button" className="admin-button admin-button-primary" disabled={!selected || action.isPending}
            onClick={() => { if (selected) { setOwner(selected.id); setChoosing(false); setRecipients([]) } }}>
            {t('numberAssignPersonal')}
          </button>
        </div>}
    </Dialog>
  </>
}
