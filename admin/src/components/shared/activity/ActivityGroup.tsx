import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { FOLDER_SYNC_RETENTION_DAYS, type ActivityActor } from '@nessie/schemas'

import type { ActivityFeed, ActivityItem } from '../../../lib/activity-feed'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useActorNames } from '../ActorName'
import { AgentAvatar } from '../AgentAvatar'
import { DelegatedTicketIdentity, delegatedTicketName } from '../DelegatedTicketIdentity'
import { QueryState } from '../QueryState'
import { UserAvatar } from '../UserAvatar'
import { activityChange, type ActivityWords } from './activity-presentation'

/**
 * What changed on one thing and who changed it, newest first — the Activity
 * group of a ticket and of a document (docs/standards/history-reads.md). One
 * component draws both: each screen hands it what its own history query read,
 * and nothing here fetches, so the two cannot drift apart.
 *
 * The end of the list is part of the answer. It says when older changes are
 * not shown because one of them names something the reader can no longer open,
 * and how far back the journal answers at all; a list that was cut never reads
 * as complete. There is no count: an exact one costs a second read and is the
 * easiest place for a hidden change to show.
 */
export const ActivityGroup = ({ feed, renderWork }: {
  feed: ActivityFeed
  renderWork?: (entry: NonNullable<ActivityItem['work']>) => ReactNode
}) => {
  const { t, i18n } = useTranslation('common')
  const { t: projects } = useTranslation('projects')
  const { token } = useAuthSession()
  const resolveActor = useActorNames()

  const someone = t('activity.someone')
  const named = (kind: 'agent' | 'user', id: string) => {
    const actor = resolveActor(kind, id)
    return { id, name: actor.named ? actor.name : someone }
  }
  const person = (kind: 'agent' | 'user', id: string, displayName?: string) => ({
    avatar: kind === 'user'
      ? <UserAvatar displayName={named(kind, id).name} size={28} token={token} userId={id} />
      : <AgentAvatar agentId={id} size={28} token={token} />,
    name: <span title={id}>{displayName || named(kind, id).name}</span>,
  })
  const authorOf = (actor: ActivityActor): { avatar: ReactNode; name: ReactNode } => {
    switch (actor.kind) {
      case 'user':
        return person('user', actor.userId)
      case 'agent':
        return person('agent', actor.agentId, actor.name)
      case 'delegated':
        return {
          avatar: (
            <UserAvatar displayName={actor.owner.name ?? someone} size={28} token={token} userId={actor.owner.userId} />
          ),
          name: <DelegatedTicketIdentity owner={actor.owner} />,
        }
      // Nobody's picture: a connected board's sync, the platform, or an author
      // that can no longer be expressed. The name says which.
      case 'source':
        return { avatar: null, name: t('activity.source') }
      case 'system':
        return { avatar: null, name: t('activity.system') }
      case 'unavailable':
        return { avatar: null, name: someone }
    }
  }
  const words: ActivityWords = {
    date: (day) => new Date(`${day}T00:00:00`).toLocaleDateString(i18n.language),
    delegated: delegatedTicketName,
    projects,
    t,
    who: (ref) => named(ref.kind, ref.kind === 'user' ? ref.userId : ref.agentId).name,
  }
  const when = (item: ActivityItem) => new Date(item.at).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })

  const since = feed.retention.kind === 'since'
    ? t('activity.retentionSince', {
      date: words.date(feed.retention.at.slice(0, 10)),
      days: FOLDER_SYNC_RETENTION_DAYS.journal,
    }) : null
  const closing = feed.end === 'unavailable' ? t('activity.stopped')
    : feed.end === 'history' ? [t(`activity.end.${feed.thing}`), since].filter(Boolean).join(' ') : null

  return (
    <div className="py-2" data-testid="activity-group">
      <QueryState
        errorLabel={t('activity.loadError')}
        loadingLabel={t('activity.loading')}
        query={feed.query}
      >
        {() => feed.entries.length === 0 && closing === null ? (
          <p className="py-2 text-sm text-[color:var(--tx3)]">{t('activity.empty')}</p>
        ) : (
          <>
            <ul className="flex flex-col">
              {feed.entries.map((item) => {
                if (item.work && renderWork) return (
                  <li className="py-2 text-sm text-[color:var(--tx2)]" data-activity-kind="work"
                    data-testid="activity-entry" key={item.id}>{renderWork(item.work)}</li>
                )
                const author = authorOf(item.actor)
                return (
                  <li className="flex gap-3 py-2" data-activity-kind={item.kind} data-testid="activity-entry" key={item.id}>
                    <div className="w-7 flex-none">{author.avatar}</div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm leading-6">
                        <span className="font-semibold text-[color:var(--tx)]">{author.name}</span>{' '}
                        {activityChange(item, words, feed.thing)}
                      </p>
                      {item.note && feed.thing === 'ticket' ? (
                        <p className="mb-1 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{item.note}</p>
                      ) : null}
                      <p className="text-xs text-[color:var(--tx3)]">
                        {item.note && feed.thing !== 'ticket'
                          ? <span className="text-[color:var(--tx2)]">“{item.note}” · </span> : null}
                        <time dateTime={item.at}>{when(item)}</time>
                      </p>
                    </div>
                  </li>
                )
              })}
            </ul>
            {feed.end === 'page' ? (
              <button
                className="admin-button admin-button-secondary admin-button-compact mt-2"
                disabled={feed.isFetchingMore}
                onClick={feed.fetchMore}
                type="button"
              >
                {t('activity.showMore')}
              </button>
            ) : null}
            {closing ? (
              <p className="mt-2 text-xs leading-5 text-[color:var(--tx3)]" data-testid="activity-closing">{closing}</p>
            ) : null}
          </>
        )}
      </QueryState>
    </div>
  )
}
