import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { MemberRosterPage, TeamMemberRecord } from '@nessie/schemas'
import type { SmsNumber } from '../../../facades/sms/contracts'
import { useSmsAction } from '../../../facades/sms/hooks'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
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
import { smsKeys } from '../../../facades/sms/keys'

/** One live UOA roster; the picker never persists a second copy of people. */
const useOwnerCandidates = (number: SmsNumber) => {
  const api = useApiClient()
  return useQuery({ queryKey: smsKeys.ownerCandidates(number.teamId),
    enabled: number.canManage && Boolean(number.teamId), queryFn: async () => {
      const people: TeamMemberRecord[] = []
      const cursors = new Set<string>()
      let cursor: string | undefined
      for (let page = 0; page < 50; page += 1) {
        const url = '/api/team/members?status=ACTIVE&limit=100'
          + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '')
        const result = await api.getPage<MemberRosterPage<TeamMemberRecord>>(url)
        people.push(...result.data.items)
        if (!result.meta?.hasMore) return people
        const next = result.meta.nextCursor
        if (!next || cursors.has(next)) break
        cursors.add(next)
        cursor = next
      }
      throw new Error('Team roster is incomplete')
    } })
}

/** Team or one exclusive personal owner; changing scope clears both responder choices. */
export const NumberOwner = ({ number }: { number: SmsNumber }) => {
  const { t } = useTranslation('sms')
  const { me, token } = useAuthSession()
  const roster = useOwnerCandidates(number)
  const action = useSmsAction()
  const menu = useContextMenu()
  const trigger = useRef<HTMLButtonElement>(null)
  const [choosing, setChoosing] = useState(false)
  const [recipients, setRecipients] = useState<Recipient[]>([])
  const meInTeam = roster.data?.find((person) => person.userId === me?.user.id)
  const owner = number.personalOwnerSubject
  const label = owner ? t('numberPersonalOwner', {
    name: number.personalOwnerName ?? t('memberUnavailable'),
  }) : t('numberTeamOwner')
  const setOwner = (subject: string | null) => {
    if (subject === owner) return
    action.mutate({ path: 'teams/' + number.teamId + '/numbers/' + number.id + '/owner',
      body: { ownerSubject: subject, revision: number.revision } })
  }
  const locked = Boolean(owner)
  const people = (roster.data ?? []).filter((person) => person.uoaSub !== meInTeam?.uoaSub)
    .map((person) => ({ id: person.uoaSub,
      uoaSub: person.uoaSub, displayName: person.displayName ?? person.uoaSub,
      email: person.email }))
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
      {roster.isPending ? <p role="status">{t('loading')}</p> : roster.isError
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
