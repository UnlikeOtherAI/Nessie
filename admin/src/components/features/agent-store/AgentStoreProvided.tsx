import { ApiClientError } from '@nessie/client-core'
import type { NessieRecruitSummary } from '@nessie/schemas'
import type { TFunction } from 'i18next'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'

import { useCommsEndpoints } from '../../../facades/comms/hooks'
import { useHireNessieRecruit, useNessieRecruits } from '../../../facades/recruits/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useToasts } from '../../../providers/ToastProvider'
import { IdentityTile } from '../../primitives/IdentityTile'
import { Notice } from '../../primitives/Notice'
import { Section } from '../../shared/PageBody'
import { QueryState } from '../../shared/QueryState'
import { Row, RowList } from '../../shared/RowList'
import { recruitAccessWords } from '../recruits/recruit-access-words'
import {
  RECRUIT_FOR_CHANNEL_PARAM,
  recruitHiredChannelPath,
  recruitParamId,
} from '../recruits/recruit-setup-view'
import { useFirstAgentConversation } from '../recruits/useFirstAgentConversation'

type RecruitCopy = { name: string; summary: string; unavailable: string }

/**
 * The recruit's words. A template whose store text was written by a platform
 * superuser is shown as written (`listing`); a recruit that ships with
 * Nessie has the app's own translated words, one case per key so every key is
 * a literal the translation lint checks. Null for a recruit this shelf has no
 * words for: one that ships for another interface.
 */
const recruitCopy = (recruit: NessieRecruitSummary, t: TFunction<'recruits'>): RecruitCopy | null => {
  if (recruit.listing) {
    return {
      name: recruit.listing.name,
      summary: recruit.listing.summary,
      unavailable: t('shelf.unavailable', { name: recruit.listing.name }),
    }
  }
  switch (recruit.key) {
    case 'advertising-agent': {
      const name = t('recruit.advertising.name')
      return { name, summary: t('recruit.advertising.summary'), unavailable: t('shelf.unavailable', { name }) }
    }
    case 'sales-director':
      return {
        name: t('recruit.salesDirector.name'),
        summary: t('recruit.salesDirector.summary'),
        unavailable: t('recruit.salesDirector.unavailable'),
      }
    default:
      return null
  }
}

/** Whether a recruit's own words hold the search text: the store's search, over the shelf. */
const matchesQuery = (copy: { name: string; summary: string }, query: string): boolean => {
  const needle = query.trim().toLocaleLowerCase()
  return needle.length === 0 || `${copy.name} ${copy.summary}`.toLocaleLowerCase().includes(needle)
}

/** The recruits a store search shows, so the catalogue can tell "no results" from "results only here". */
export const useProvidedRecruitMatches = (query: string): string[] => {
  const { t } = useTranslation('recruits')
  const recruits = useNessieRecruits()
  return (recruits.data?.recruits ?? []).flatMap((recruit) => {
    const copy = recruitCopy(recruit, t)
    return copy && matchesQuery(copy, query) ? [recruit.key] : []
  })
}

/**
 * The customer channel a doorway was pressed on, only once it is a channel of
 * the selected team whose agents this person manages; anything else is ignored.
 */
const useForChannel = (): string | null => {
  const [params] = useSearchParams()
  const requested = recruitParamId(params.get(RECRUIT_FOR_CHANNEL_PARAM))
  const endpoints = useCommsEndpoints(requested !== null)
  if (!requested) return null
  const endpoint = endpoints.data?.endpoints.find((candidate) => candidate.id === requested)
  return endpoint?.canManageAgents ? endpoint.id : null
}

const initialsOf = (name: string): string =>
  name.split(/\s+/u).filter(Boolean).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join('')

/**
 * What a recruit does and what hiring it means, under its name. These are the
 * sentences a person decides on, so they wrap instead of being cut off like a
 * row's one-line subtitle.
 */
const RecruitWords = ({ children }: { children: ReactNode }) => (
  <span className="mt-0.5 grid gap-1 text-xs text-[color:var(--tx3)]">{children}</span>
)

/**
 * What the recruit's job needs beyond the defaults, listed before Hire: the
 * press grants each one this reader may grant; the others are named with who
 * can give them, and wait on the agent's setup list.
 */
const RecruitAccessList = ({ recruit }: { recruit: NessieRecruitSummary }) => {
  const { t } = useTranslation('recruits')
  if (recruit.access.length === 0) return null
  const later = recruit.access.some((offer) => !offer.canGrant)
  return (
    <span className="grid gap-0.5" data-testid={`recruit-access-${recruit.key}`}>
      <span>{t('access.heading')}</span>
      <ul className="m-0 list-disc pl-4">
        {recruit.access.map((offer) => (
          <li data-access={offer.access} data-can-grant={String(offer.canGrant)} key={offer.access}>
            {recruitAccessWords(offer.access, t).offer}
            {offer.canGrant ? null : <> {t('access.adminLater')}</>}
          </li>
        ))}
      </ul>
      {later ? <span>{t('access.whoCanGive')}</span> : null}
    </span>
  )
}

const RecruitUnavailable = ({ recruit, sentence }: { recruit: NessieRecruitSummary; sentence: string }) => {
  const { t } = useTranslation('recruits')
  const review = recruit.skillReview
  return (
    <span className="text-xs text-[color:var(--tx3)]" data-testid={`recruit-unavailable-${recruit.key}`}>
      {sentence}
      {review ? (
        <>
          {' '}
          <Link className="text-[color:var(--lnk)] hover:underline" to={review.skillId
            ? `/admin/advanced/skills/${encodeURIComponent(review.skillId)}` : '/admin/advanced/skills'}>
            {t('shelf.openSkill')}
          </Link>
        </>
      ) : null}
    </span>
  )
}

/**
 * "Provided by Nessie": agents Nessie made for a job, which a team hires as
 * its own (docs/standards/nessie-recruits.md). Hire makes an ordinary shared
 * agent owned by the person pressing it and opens its page — or, from a
 * customer channel's doorway, returns to that channel to give it a role.
 * Once the team has one, the row opens it. A store search narrows the shelf
 * to the recruits whose words match (`keys`).
 */
export const AgentStoreProvided = ({ keys }: { keys?: readonly string[] }) => {
  const { t, recruits, hire, rows, hireRecruit, error } = useRecruitShelf(keys)
  if (recruits.isSuccess && rows.length === 0) return null
  return (
    <div className="mt-8" data-testid="agent-store-provided">
      <Section description={t('shelf.description')} title={t('shelf.title')}>
        <QueryState className="py-4" errorLabel={t('shelf.error')} loadingLabel={t('shelf.loading')} query={recruits}>
          {() => (
            <RowList label={t('shelf.title')}>
              {rows.map(({ copy, recruit }) => {
                const leading = <IdentityTile fallback={{ kind: 'initials', text: initialsOf(copy.name) }}
                  imageUrl={null} label={copy.name} size={32} />
                if (recruit.hiredAgentId) {
                  return (
                    <Row
                      data={{ 'data-recruit': recruit.key }}
                      href={`/admin/agents/${encodeURIComponent(recruit.hiredAgentId)}`}
                      key={recruit.key}
                      leading={leading}
                      title={copy.name}
                      trailing={<span className="text-xs text-[color:var(--tx3)]">{t('shelf.inTeam')}</span>}
                    >
                      <RecruitWords>{copy.summary}</RecruitWords>
                    </Row>
                  )
                }
                return (
                  <Row
                    data={{ 'data-recruit': recruit.key }}
                    key={recruit.key}
                    leading={leading}
                    title={copy.name}
                    trailing={recruit.canHire && recruit.available ? (
                      <button
                        className="admin-button admin-button-primary admin-button-compact"
                        data-testid={`recruit-hire-${recruit.key}`}
                        disabled={hire.isPending}
                        onClick={() => hireRecruit(recruit, copy)}
                        type="button"
                      >
                        {hire.isPending ? t('shelf.hiring') : t('shelf.hire')}
                      </button>
                    ) : undefined}
                  >
                    <RecruitWords>
                      <span>{copy.summary}</span>
                      {/* A recruit with a team of its own: the hire makes them all, or nothing. */}
                      {recruit.agentCount > 1 ? (
                        <span data-testid={`recruit-team-${recruit.key}`}>
                          {t('shelf.comesWith', { count: recruit.agentCount - 1 })}
                        </span>
                      ) : null}
                      {/* A reader who may not hire is told why there is no button. */}
                      {recruit.hireAccessRequired ? <span>{t('shelf.accessRequired')}</span> : recruit.available
                        ? (
                          <span>
                            {/* The app's own sentence is about the Sales Director; a template gets a plain one. */}
                            {!recruit.canHire ? t('shelf.cannotHire')
                              : recruit.listing || recruit.key !== 'sales-director' ? t('shelf.beforeHireGeneric') : t('shelf.beforeHire')}
                          </span>
                        )
                        : <RecruitUnavailable recruit={recruit} sentence={copy.unavailable} />}
                      {recruit.canHire && recruit.available ? <RecruitAccessList recruit={recruit} /> : null}
                    </RecruitWords>
                  </Row>
                )
              })}
            </RowList>
          )}
        </QueryState>
        {error ? <Notice role="alert" size="sm" tone="danger">{error}</Notice> : null}
      </Section>
    </div>
  )
}

export function useRecruitShelf(keys?: readonly string[]) {
  const { t } = useTranslation('recruits')
  const recruits = useNessieRecruits()
  const hire = useHireNessieRecruit()
  const navigate = useOpenRoute()
  const firstConversation = useFirstAgentConversation()
  const forChannel = useForChannel()
  const { pushToast } = useToasts()
  const [error, setError] = useState<string | null>(null)
  const rows = (recruits.data?.recruits ?? []).flatMap((recruit) => {
    const copy = recruitCopy(recruit, t)
    return copy && (!keys || keys.includes(recruit.key)) ? [{ copy, recruit }] : []
  })

  const hireRecruit = (recruit: NessieRecruitSummary, copy: RecruitCopy) => {
    setError(null)
    // The press grants what the list above showed this reader may grant.
    const access = recruit.access.flatMap((offer) => (offer.canGrant ? [offer.access] : []))
    hire.mutate({ access, key: recruit.key }, {
      onError: (cause) => {
        const code = cause instanceof ApiClientError ? cause.code : undefined
        setError(code === 'RECRUIT_NAME_TAKEN' ? t('shelf.nameTaken', { name: copy.name })
          : code === 'RECRUIT_UNAVAILABLE' ? copy.unavailable : t('shelf.hireError'))
      },
      onSuccess: (result) => {
        if (result.created) {
          const hired = result.subAgentCount > 0
            ? t('shelf.hiredWith', { count: result.subAgentCount }) : t('shelf.hired')
          pushToast({
            // The first message is sent in the person's name: say so, so it is no surprise.
            body: result.afterImport && !forChannel ? `${hired} ${t('shelf.firstMessageSent')}` : hired,
            title: result.name,
          })
        }
        const agentPath = `/admin/agents/${encodeURIComponent(result.agentId)}`
        if (forChannel) void navigate(recruitHiredChannelPath(forChannel, result.agentId))
        // A new agent that came with notes starts by going through them with the person who added it.
        else if (result.created && result.afterImport) firstConversation(result.agentId, agentPath)
        else void navigate(agentPath)
      },
    })
  }

  return { t, recruits, hire, rows, hireRecruit, error }
}
