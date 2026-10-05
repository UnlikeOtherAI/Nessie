import type { AgentCardPresenter, BrowserLoginCardPresenter, BrowserSignInState } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../primitives/icons'
import type { PillTone } from '../../primitives/Pill'

/**
 * What a sign-in card says while it waits: the pages the agent left open, that
 * the person signs in themselves and is not watched while they do, and whose
 * browser the sign-in is saved in.
 *
 * It names no per-site status. Nessie cannot see a sign-in happen, so a tick
 * beside a site would be a guess; the agent reports what it finds afterwards.
 *
 * Design: docs/plans/2026-10-05-finance-agent/ui.md §2.
 */
export const AgentCardSignIn = ({ agentName, login }: {
  agentName: string
  login: BrowserLoginCardPresenter
}) => {
  const { t } = useTranslation('channels')
  const sites = login.sites ?? []
  return (
    <div className="agent-card-sign-in" data-testid="agent-card-sign-in">
      {sites.length > 0 ? (
        <ul aria-label={t('child.agentCard.signInSites')} className="agent-card-sites">
          {sites.map((site) => (
            <li key={`${site.label}-${site.host}`}>
              <span>{site.label}</span>
              <span>{site.host}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="agent-card-sign-in-notes">
        <Icon className="agent-card-secure-mark" name="lock" size="sm" />
        <div>
          <p>{t('child.agentCard.signInPrivacy', { agent: agentName })}</p>
          <p>{t(login.session === 'team' ? 'child.agentCard.signInSavedTeam' : 'child.agentCard.signInSavedPersonal')}</p>
        </div>
      </div>
    </div>
  )
}

/** Absent on a card from a server that predates the state: nobody has started. */
export const signInState = (login: BrowserLoginCardPresenter): BrowserSignInState => login.state ?? 'waiting'

/**
 * A sign-in card's pill follows the hand-off rather than the card: "Waiting"
 * says nothing about whether the computer is open or ready to hand back.
 */
export const signInPill = (
  login: BrowserLoginCardPresenter,
  status: AgentCardPresenter['status'],
): { key: string; tone: PillTone } | null => {
  if (status === 'resolved') return { key: 'child.agentCard.signInHandedBack', tone: 'success' }
  if (status !== 'open') return null
  const state = signInState(login)
  return state === 'open'
    ? { key: 'child.agentCard.signInOpen', tone: 'warning' }
    : state === 'signed_in'
      ? { key: 'child.agentCard.signInReady', tone: 'success' }
      : { key: 'child.agentCard.signInWaiting', tone: 'accent' }
}

/**
 * Where "Open computer" leads when the server says `here`: this conversation's
 * own Browser tool, carrying the card so the tool can say what the hand-off is
 * for and hand back when it ends.
 */
export const signInDoorwayHere = (login: BrowserLoginCardPresenter, cardId: string): string | null =>
  login.doorway === 'here' && login.channelId
    ? `/channels/${login.channelId}/tools/browser?handoff=${cardId}`
    : null
