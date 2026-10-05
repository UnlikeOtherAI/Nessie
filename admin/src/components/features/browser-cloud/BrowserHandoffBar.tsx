import type { AgentCardPresenter } from '@nessie/schemas'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

import { useAgentCard } from '../../../facades/agent-cards/hooks'
import { useResumeAgentBrowser } from '../../../facades/browser-cloud/hooks'
import { Icon } from '../../primitives/icons'

/** The address parameter a sign-in card's "Open computer" arrives with. */
export const HANDOFF_PARAM = 'handoff'

const CARD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu

/** A sign-in card that is still waiting on this person, or null. */
type OpenHandoff = AgentCardPresenter & { browserLogin: NonNullable<AgentCardPresenter['browserLogin']> }

/**
 * The hand-off a person arrived for, read from the address.
 *
 * A sign-in card's "Open computer" opens the Browser tool of the agent's own
 * conversation with `?handoff=<cardId>`. While that card is open for the
 * reader, the tool knows what the visit is for: it brings the agent's browser
 * back without a second press, says which sites to sign in to, and calls its
 * Done "Hand back to <agent>". When the card closes — handed back here, or
 * answered anywhere else — the parameter leaves the address, so Back never
 * reopens a finished hand-off.
 *
 * Design: docs/plans/2026-10-05-finance-agent/ui.md §2.
 */
export const useBrowserHandoff = ({ agentId, sessionId, threadId, onResumed }: {
  /** Null in a person's own browser, which no card hands off. */
  agentId: string | null
  sessionId: string | null
  threadId: string | null
  /** The browser the hand-off brought back, for the panel to open and claim. */
  onResumed: (sessionId: string) => void
}): OpenHandoff | null => {
  const [searchParams, setSearchParams] = useSearchParams()
  const raw = searchParams.get(HANDOFF_PARAM)
  const cardId = agentId !== null && raw !== null && CARD_ID.test(raw) ? raw : undefined
  const card = useAgentCard(cardId)
  const waiting = card.data?.status === 'open' && card.data.action === 'respond' && card.data.browserLogin
    ? (card.data as OpenHandoff)
    : null
  const { mutate: resume } = useResumeAgentBrowser(threadId, agentId)
  // Once per arrival: a browser the person then stops is theirs to restart.
  const resumed = useRef(false)
  const wantsResume = waiting !== null && sessionId === null && threadId !== null

  useEffect(() => {
    if (!wantsResume || resumed.current) return
    resumed.current = true
    // A refusal shows on the resting face, whose own play control explains it.
    resume(undefined, { onSuccess: (result) => onResumed(result.sessionId) })
  }, [onResumed, resume, wantsResume])

  // The card is settled, or was never this person's to answer.
  const finished = cardId !== undefined && card.data !== undefined && waiting === null
  useEffect(() => {
    if (!finished) return
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      next.delete(HANDOFF_PARAM)
      return next
    }, { replace: true })
  }, [finished, setSearchParams])

  return waiting
}

/** What the hand-off is for, above the browser while the person signs in. */
export const BrowserHandoffBar = ({ handoff }: { handoff: OpenHandoff }) => {
  const { t } = useTranslation('browserCloud')
  const sites = handoff.browserLogin.sites ?? []
  const names = sites.length > 0 ? sites.map((site) => site.label).join(' · ') : handoff.browserLogin.service
  return (
    <div
      className="flex flex-shrink-0 items-start gap-2 border-b border-[color:var(--sep)] bg-[color:var(--accent-soft)] px-4 py-2 text-sm"
      data-testid="browser-handoff-bar"
      role="status"
    >
      <Icon className="mt-0.5 text-[color:var(--tx2)]" name="computer" size="md" />
      <p className="min-w-0">
        <span className="font-medium text-[color:var(--tx)]">{t('handoff.signInTo', { sites: names })}</span>{' '}
        <span className="text-[color:var(--tx2)]">
          {t('handoff.thenHandBack', { agent: handoff.agentName ?? t('common.agent') })}
        </span>
      </p>
    </div>
  )
}
