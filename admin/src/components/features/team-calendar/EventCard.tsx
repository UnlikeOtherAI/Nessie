import type { GuestReply } from '@nessie/schemas'
import { Check, Clock, HelpCircle, MapPin, Video, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { UserAvatar } from '../../shared/UserAvatar'
import type { PersonColour } from './days'

/** Somebody an event names: a teammate (drawn with their picture) or an address from outside the team. */
export type CardPerson = {
  key: string
  name: string
  /** A teammate's id: their own picture is drawn. Absent for a guest from outside. */
  userId?: string
  displayName?: string | null
  /** What they answered the invitation; absent where nothing was sent (a calendar kept in Nessie). */
  reply?: GuestReply
}

/**
 * What an event's card says, already in the reader's words. Built from what
 * the page drew, so it holds nothing the reader was not already shown.
 */
export type EventCardModel = {
  /** The event's title, or "Busy", "Away" or "Free" where only the time is shown. */
  title: string
  kind: 'busy' | 'free' | 'away'
  /** The title is the event's own, not the word for its kind. */
  titled: boolean
  when: string
  where?: string
  /** True when it is held online, false when it has a place to be at; absent when neither is known. */
  online?: boolean
  /** Whose row or which calendar it is on. */
  owner: string
  colour?: PersonColour
  people: readonly CardPerson[]
  everyone?: boolean
  /** Guests left out of a long list. */
  more?: number
  /** "Also in this meeting: …", when other rows on screen hold it. */
  alsoIn?: string | null
  notes?: string
  /** A sentence about what is shown: only the time, or marked as free. */
  note?: string
}

const REPLIES: readonly GuestReply[] = ['accepted', 'declined', 'tentative', 'pending']
const REPLY_ICON = { accepted: Check, declined: X, tentative: HelpCircle, pending: Clock } as const
/** How many faces a hover card draws before it counts the rest. */
const HOVER_FACES = 7

/**
 * An event, as a card: its title, whether it is online or in person, when and
 * where, who is in it with their pictures, and how many answered what. The
 * hover card is the short form; the details popup is the same card in full,
 * with each person on a line of their own.
 */
export const EventCard = ({ model, full = false }: { model: EventCardModel; full?: boolean }) => {
  const { t } = useTranslation('teamCalendar')
  const { token } = useAuthSession()
  const tally = REPLIES.map((reply) => [reply, model.people.filter((person) => person.reply === reply).length] as const)
    .filter(([, count]) => count > 0)
  const faces = full ? model.people : model.people.slice(0, HOVER_FACES)
  const uncounted = model.people.length - faces.length + (model.more ?? 0)
  const size = full ? 22 : 20
  const face = (person: CardPerson) => (person.userId
    ? <UserAvatar displayName={person.displayName ?? person.name} size={size} token={token} userId={person.userId} />
    : <span aria-hidden="true" className="tcal-card-initial">{person.name.trim().charAt(0).toUpperCase() || '?'}</span>)
  const mark = (person: CardPerson) => {
    if (!person.reply) return null
    const Icon = REPLY_ICON[person.reply]
    return (
      <span className="tcal-card-reply" data-reply={person.reply} title={t(`card.reply.${person.reply}`)}>
        <Icon aria-hidden="true" size={11} strokeWidth={2.4} />
        <span className="tcal-sr">{t(`card.reply.${person.reply}`)}</span>
      </span>
    )
  }

  return (
    <div className="tcal-card" data-full={full ? '' : undefined} data-person-colour={model.colour}>
      <p className="tcal-card-owner"><span aria-hidden="true" className="tcal-swatch" />{model.owner}</p>
      <p className="tcal-card-title">{model.title}</p>
      <p className="tcal-card-chips">
        {model.titled ? <span className="tcal-chip" data-kind={model.kind}>{t(model.kind)}</span> : null}
        {model.online === undefined ? null : (
          <span className="tcal-chip" data-where={model.online ? 'online' : 'place'}>
            {model.online
              ? <Video aria-hidden="true" size={11} strokeWidth={2} /> : <MapPin aria-hidden="true" size={11} strokeWidth={2} />}
            {t(model.online ? 'card.online' : 'card.inPerson')}
          </span>
        )}
      </p>
      <p className="tcal-card-line">{model.when}</p>
      {model.where ? <p className="tcal-card-line tcal-card-where">{model.where}</p> : null}
      {model.everyone ? <p className="tcal-card-line">{t('nessie.event.everyoneNamed')}</p> : null}
      {faces.length === 0 ? null : full ? (
        <ul className="tcal-card-people">
          {faces.map((person) => (
            <li key={person.key}>{face(person)}<span className="tcal-card-name">{person.name}</span>{mark(person)}</li>
          ))}
        </ul>
      ) : (
        <p className="tcal-card-faces">
          {faces.map((person) => (
            <span className="tcal-card-face" key={person.key} title={person.name}>{face(person)}{mark(person)}</span>
          ))}
          {uncounted > 0 ? <span className="tcal-card-more">+{uncounted}</span> : null}
        </p>
      )}
      {full && model.more ? <p className="tcal-card-note">{t('details.more', { count: model.more })}</p> : null}
      {tally.length === 0 ? null : (
        <p className="tcal-card-tally">
          {tally.map(([reply, count]) => (
            <span data-reply={reply} key={reply}>{t('card.tally', { label: t(`card.reply.${reply}`), count })}</span>
          ))}
        </p>
      )}
      {model.alsoIn ? <p className="tcal-card-line">{model.alsoIn}</p> : null}
      {full && model.notes ? <p className="tcal-card-notes">{model.notes}</p> : null}
      {model.note ? <p className="tcal-card-note">{model.note}</p> : null}
    </div>
  )
}
