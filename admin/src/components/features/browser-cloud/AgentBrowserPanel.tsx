import { Skeleton } from '../../primitives/Skeleton'
import { Suspense, useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { AgentRecord } from '../../../lib/api-client'
import { useAgentBrowser, useResetAgentBrowser } from '../../../facades/browser-cloud/hooks'
import { useOpenedOnce } from '../../../hooks/useOpenedOnce'
import { Pill } from '../../primitives/Pill'
import { SectionLabel } from '../../primitives/SectionLabel'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { FormError } from '../../shared/FormActions'
import { PrivateAgentHomeLink } from '../agents/PrivateAgentHomeLink'
import { ChromeCookieImportDialog } from './chrome-cookie-import-doorway'

type AgentBrowserPanelProps = {
  agent: AgentRecord
  /**
   * Off inside the browser column, whose own bar already says "Browser":
   * the agent's configuration page needs the heading to separate this card
   * from its neighbours, and a column of one card does not.
   */
  heading?: boolean
  threadId?: string | null
}

const formatDate = (iso: string, locale: string): string =>
  new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })

/**
 * What this agent's browser is signed in to, and the way to undo it.
 *
 * An ordinary team agent's browser is its team's team session, shared with
 * every other agent of the team, so the card says so and its reset is the
 * team's. A personal or global agent's is the reader's own personal session
 * in this team, which the card names as theirs. A team session holding a
 * sign-in nobody confirmed for the whole team is reset-only; neither the
 * service nor the signer is exposed.
 */
export const AgentBrowserPanel = ({ agent, heading = true, threadId = null }: AgentBrowserPanelProps) => {
  const { t, i18n } = useTranslation('browserCloud')
  const browser = useAgentBrowser(agent.id)
  const reset = useResetAgentBrowser(agent.id)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  // In the tree from its first opening onwards: it plays its close motion and
  // keeps a request under way between two openings.
  const importOpened = useOpenedOnce(importOpen)

  const row = browser.data?.browser ?? null
  // Before the team session exists there is no row to ask; an ordinary team
  // agent is exactly the one that will open it.
  const teamBrowser = row ? row.kind === 'team' : agent.visibility !== 'private' && !agent.systemManaged

  const run = () => {
    setError(null)
    reset.mutate(undefined, {
      onError: () => {
        setError(t('agent.resetError'))
        setConfirming(false)
      },
      onSuccess: () => setConfirming(false),
    })
  }

  return (
    <section className="admin-card p-4">
      {heading ? <SectionLabel>{t('common.browser')}</SectionLabel> : null}
      {browser.isLoading ? (
        <Skeleton className="mt-3" label={t('common.loading')} variant="detail" />
      ) : browser.isError ? (
        // A failed read is not an empty one. Saying "no browser yet" here
        // would be a guess presented as a fact — and it is the wrong guess on
        // a system-managed agent, whose record this route refuses to hand out.
        <div className="mt-3 flex items-baseline gap-3">
          <p className="text-sm text-[color:var(--tx2)]">
            {t('agent.loadFailed')}
          </p>
          <button
            className="text-sm text-[color:var(--lnk)] hover:underline"
            onClick={() => void browser.refetch()}
            type="button"
          >
            {t('common.tryAgain')}
          </button>
        </div>
      ) : !row ? (
        <div className="mt-3 grid gap-2 text-sm text-[color:var(--tx2)]">
          <p>
            {t(teamBrowser ? 'agent.emptyTeam' : 'agent.emptyPersonal')}
          </p>
          {agent.visibility === 'private' && agent.browserEnabled === true && !threadId ? (
            <span className="flex flex-wrap items-center gap-1">
              <PrivateAgentHomeLink agent={agent} className="text-sm text-[color:var(--lnk)] hover:underline" />
              <span>{t('agent.importLink')}</span>
            </span>
          ) : null}
        </div>
      ) : (
        <div className="mt-3 grid gap-4">
          <p className="text-sm text-[color:var(--tx)]">
            {t(teamBrowser ? 'agent.teamBrowser' : 'agent.personalBrowser')}
          </p>
          <div className="flex items-start justify-between gap-4">
            <p className="text-sm text-[color:var(--tx2)]">
              {row.connectionScope === 'platform' ? t('agent.platformAccount') : row.connectionScope === 'organization'
                ? t('agent.companyAccount')
                : t('agent.personalAccount')}
              {' '}{row.lastUsedAt
                ? t('agent.lastUsed', { date: formatDate(row.lastUsedAt, i18n.resolvedLanguage ?? 'en-GB') })
                : t('agent.neverUsed')}
            </p>
            {row.inUse ? <Pill size="sm" tone="success">{t('agent.openNow')}</Pill> : null}
          </div>

          {row.loginStatus === 'legacy_team_human' ? (
            <div className="grid gap-2 border border-[color:var(--danger)] bg-[color:var(--danger-soft)] p-3">
              <p className="text-sm font-medium text-[color:var(--tx)]">
                {t('agent.privateLegacyTitle')}
              </p>
              <p className="text-sm text-[color:var(--tx2)]">
                {t('agent.privateLegacyBody')}
              </p>
            </div>
          ) : row.logins.length === 0 ? (
            <p className="text-sm text-[color:var(--tx2)]">
              {t(teamBrowser ? 'agent.signedOutTeam' : 'agent.signedOut')}
            </p>
          ) : (
            <div className="grid gap-2">
              <SectionLabel as="span" size="xs">{t('agent.signedInTo')}</SectionLabel>
              <ul className="grid gap-2">
                {row.logins.map((login) => (
                  <li
                    className="flex items-baseline justify-between gap-3 border-b border-[color:var(--sep)] pb-2 last:border-0 last:pb-0"
                    key={login.id}
                  >
                    <span className="text-sm text-[color:var(--tx)]">{login.serviceHint}</span>
                    <span className="text-xs text-[color:var(--tx3)]">
                      {login.signedInByName ?? t('agent.someone')} · {formatDate(login.createdAt, i18n.language)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="border-t border-[color:var(--sep)] pt-3">
            {agent.visibility === 'private' && agent.browserEnabled === true && threadId ? (
              <button
                className="admin-button admin-button-secondary admin-button-compact mr-2"
                disabled={row.inUse}
                onClick={() => setImportOpen(true)}
                onFocus={ChromeCookieImportDialog.preload}
                onPointerEnter={ChromeCookieImportDialog.preload}
                type="button"
              >
                {t('agent.importSelected')}
              </button>
            ) : null}
            <button
              className="admin-button admin-button-danger admin-button-compact"
              disabled={reset.isPending || row.inUse}
              onClick={() => setConfirming(true)}
              type="button"
            >
              {t('agent.signOutReset')}
            </button>
            <p className="mt-2 text-xs text-[color:var(--tx3)]">
              {row.inUse
                ? t('agent.closeBeforeReset')
                : t('agent.resetDescription')}
            </p>
          </div>
        </div>
      )}

      <FormError className="mt-3">{error}</FormError>

      <ConfirmDialog
        body={t(teamBrowser ? 'agent.resetWarningTeam' : 'agent.resetWarning')}
        confirmLabel={t('agent.signOutReset')}
        destructive
        onCancel={() => setConfirming(false)}
        onConfirm={run}
        open={confirming}
        pending={reset.isPending}
        title={t(teamBrowser ? 'agent.resetTitleTeam' : 'agent.resetTitle')}
      />
      {threadId && importOpened ? (
        <Suspense fallback={null}>
          <ChromeCookieImportDialog
            agent={agent}
            onClose={() => setImportOpen(false)}
            open={importOpen}
            threadId={threadId}
          />
        </Suspense>
      ) : null}
    </section>
  )
}
