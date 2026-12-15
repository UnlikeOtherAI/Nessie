import { Suspense, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useOpenedOnce } from '../../../hooks/useOpenedOnce'

import type { AgentRecord, DirectBrowserSession } from '../../../lib/api-client'
import { ApiClientError } from '@nessie/client-core'
import {
  useAgentBrowserTabs,
  useDirectBrowser,
  useResumeAgentBrowser,
  useResumeDirectBrowser,
} from '../../../facades/browser-cloud/hooks'
import { Icon } from '../../primitives/icons'
import { Pill } from '../../primitives/Pill'
import { TabBar } from '../../primitives/TabBar'
import { FormError } from '../../shared/FormActions'
import { AgentBrowserPanel } from './AgentBrowserPanel'
import { browserRestingSurface } from './browser-resting-surface'
import { browserBillingRecovery } from './browser-billing-recovery'
import { ChromeCookieImportDialog } from './chrome-cookie-import-doorway'
import { DirectSessionNotes, DirectSessionPicker } from './DirectBrowserSession'

type BrowserLastStateProps = {
  /** Personal Chrome imports belong to private homes, never public dashboard conversations. */
  allowCookieImport?: boolean
  /** Null for the person's own browser in their conversation with themselves. */
  agent: AgentRecord | null
  /** With no agent: which session the person opens, and how they change it. */
  direct?: { onChange: (session: DirectBrowserSession) => void; session: DirectBrowserSession }
  threadId: string | null
  /**
   * A resumed session is on its way: the resume answered, and the panel is
   * waiting for the session to show up in the thread's list. The face stays
   * in its opening state until then — the window is not pressable twice.
   */
  opening: boolean
  /** The browser is coming back under this session; open it for the person. */
  onResumed: (sessionId: string) => void
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

const formatWhen = (iso: string, locale: string): string =>
  new Date(iso).toLocaleString(locale, {
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    month: 'short',
  })

/** Recoverable browser errors use stable codes; server prose is not UI copy. */
type ResumeRecovery = {
  action?: string
  href?: string
  message: string
}

const describeResumeError = (
  error: unknown,
  t: (key: string) => string,
  direct: boolean,
): ResumeRecovery | null => {
  if (!error) return null
  if (error instanceof ApiClientError) {
    const recovery = error.details as { recovery?: { href?: unknown } } | undefined
    const serverRecovery = recovery?.recovery
    const href = typeof serverRecovery?.href === 'string' ? serverRecovery.href : undefined
    const billing = browserBillingRecovery(error.code, t, error.status)
    if (billing) return billing
    if (error.code === 'CLOUD_BROWSER_NO_CONNECTION') {
      return { message: t('resume.noConnection') }
    }
    if (error.code === 'CLOUD_BROWSER_AUTH_FAILED') {
      return { message: t('resume.authFailed') }
    }
    if (error.code === 'CLOUD_BROWSER_SESSION_ALREADY_OPEN') {
      return { message: t(direct ? 'direct.alreadyOpen' : 'resume.alreadyOpen') }
    }
    if (error.code === 'AGENT_BROWSER_QUARANTINED') {
      return { message: t('lastState.quarantined') }
    }
    if (error.code === 'CLOUD_BROWSER_CAPACITY') {
      return { message: t('resume.capacity') }
    }
    if (error.code === 'AGENT_BROWSER_SIGNED_IN_BY_OTHERS') {
      return { message: t('resume.signedInBySomeoneElse') }
    }
    if (error.code === 'CLOUD_BROWSER_UNREACHABLE') {
      return {
        action: t('resume.tryAgain'),
        href,
        message: t('resume.unreachable'),
      }
    }
  }
  return { message: t('resume.failed') }
}

/**
 * The window when there is no picture: a drawn browser with the address in
 * its bar, so it is unmistakably a browser and says honestly what it knows —
 * where the page was, not what it looked like.
 */
const PlaceholderWindow = ({ address }: { address: string | null }) => (
  <div aria-hidden="true" className="absolute inset-0 flex flex-col bg-[color:var(--bg2)]">
    <div className="flex items-center gap-1.5 border-b border-[color:var(--sep)] px-3 py-2">
      <span className="h-2 w-2 rounded-full bg-[color:var(--tx3)] opacity-40" />
      <span className="h-2 w-2 rounded-full bg-[color:var(--tx3)] opacity-40" />
      <span className="h-2 w-2 rounded-full bg-[color:var(--tx3)] opacity-40" />
      <span className="ml-2 flex h-5 flex-1 items-center truncate rounded-sm bg-[color:var(--overlay-weak)] px-2 text-[11px] text-[color:var(--tx3)]">
        {address ?? ''}
      </span>
    </div>
  </div>
)

/**
 * The browser panel's idle face: where the browser left off, not an apology.
 *
 * A persistent Browser button is pressed far more often than the agent is
 * browsing. What answers that press is the window itself — the tabs this
 * agent left in its session, what each was showing, and when — under a play
 * button, and the window is the control: pressing it brings the same browser
 * back on the same sign-ins at the same addresses, full screen. A browser that
 * has never run here shows the start page it will open on
 * (`browserRestingSurface`), so it is never an empty rectangle. In a team
 * session the tabs are only this agent's. The tab strip is the design system's
 * `TabBar`, the same control the live viewer uses for live tabs, so the two
 * faces read as one; the still picture with "Seen …" under it is what says
 * these are remembered.
 *
 * With no agent it is the person's own browser, in their conversation with
 * themselves: they pick the session — their personal one, the team's, or a
 * private window — and the face shows *their* tabs there, never an agent's.
 */
export const BrowserLastState = ({
  agent, direct, onResumed, opening, threadId, allowCookieImport = true,
}: BrowserLastStateProps) => {
  const { t, i18n } = useTranslation('browserCloud')
  const openRoute = useOpenRoute()
  const directSession = agent === null ? direct?.session ?? 'personal' : null
  const agentTabs = useAgentBrowserTabs(threadId, agent?.id ?? null)
  const directFace = useDirectBrowser(threadId, directSession)
  const tabs = directSession ? directFace : agentTabs
  const resumeAgent = useResumeAgentBrowser(threadId, agent?.id ?? null)
  const resumeDirect = useResumeDirectBrowser(threadId)
  const resume = directSession ? resumeDirect : resumeAgent
  const rows = tabs.data?.tabs ?? []
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  // In the tree from its first opening onwards: it plays its close motion and
  // keeps a request under way between two openings.
  const importOpened = useOpenedOnce(importOpen)
  // Follow the first tab until the reader picks one, and never point at a tab
  // a fresh capture has since removed.
  const selected = rows.find((row) => row.id === selectedId) ?? rows[0] ?? null

  const busy = resume.isPending || opening
  const quarantined = tabs.data?.quarantined === true
  const canOpen = threadId !== null && !busy && !quarantined
  const start = () => {
    if (!canOpen) return
    const onSuccess = (result: { sessionId: string }) => onResumed(result.sessionId)
    if (directSession) resumeDirect.mutate(directSession, { onSuccess })
    else resumeAgent.mutate(undefined, { onSuccess })
  }
  const surface = browserRestingSurface({
    hasTabs: rows.length > 0,
    selected,
    startPage: tabs.data?.startPage ?? null,
  })
  const recovery = describeResumeError(resume.error, t, directSession !== null)
  const seen = selected?.capturedAt ? t('lastState.seen', { date: formatWhen(selected.capturedAt, i18n.language) }) : null
  const instruction = busy
    ? t('lastState.opening')
    : t('lastState.tapToOpen')

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-shrink-0 items-center gap-2 px-4 py-2">
        <span className="truncate text-sm font-medium text-[color:var(--tx)]">{agent?.name ?? t('direct.you')}</span>
        <Pill size="sm" tone="muted">
          {t(tabs.data?.hasBrowser ? 'viewer.pillClosed' : 'lastState.notOpened')}
        </Pill>
        <button
          className="admin-button admin-button-primary admin-button-compact ml-auto"
          disabled={!canOpen}
          onClick={start}
          type="button"
        >
          {busy ? t('lastState.opening') : t('lastState.openBrowser')}
        </button>
      </div>

      {directSession && direct ? (
        <div className="flex-shrink-0 px-3 pb-2">
          <DirectSessionPicker disabled={busy} onChange={direct.onChange} value={directSession} />
        </div>
      ) : null}

      {quarantined ? (
        <FormError className="mx-3 mb-2">
          {t('lastState.quarantined')}
        </FormError>
      ) : null}

      {rows.length > 1 ? (
        <div className="flex-shrink-0 px-3 pb-2">
          <TabBar
            ariaLabel={t('lastState.rememberedTabs')}
            items={rows.map((row) => ({
              label: row.title || hostOf(row.url) || t('lastState.tab'),
              title: row.url,
              value: row.id,
            }))}
            onChange={setSelectedId}
            size="sm"
            value={selected?.id ?? ''}
          />
        </div>
      ) : null}

      {recovery ? (
        <FormError className="mx-3 mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>{recovery.message}</span>
          {recovery.href && recovery.action ? (
            <button className="font-semibold text-[color:var(--lnk)] hover:underline" type="button"
              onClick={() => { if (recovery.href) openRoute(recovery.href) }}>
              {recovery.action}
            </button>
          ) : recovery.action ? (
            <button
              className="font-semibold text-[color:var(--lnk)] hover:underline"
              disabled={busy}
              onClick={start}
              type="button"
            >
              {recovery.action}
            </button>
          ) : null}
        </FormError>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto">
        <button
          aria-label={
            selected
              ? t('lastState.openOn', { page: selected.title || hostOf(selected.url), seen: seen ? `, ${seen}` : '' })
              : t('lastState.open')
          }
          className="group mx-3 mb-3 block w-[calc(100%-1.5rem)] overflow-hidden border border-[color:var(--sep)] bg-[color:var(--bg2)] text-left transition-shadow hover:shadow-[0_0_0_2px_var(--accent)] disabled:opacity-60"
          disabled={!canOpen}
          onClick={start}
          type="button"
        >
          <span className="relative block aspect-[16/10] w-full overflow-hidden">
            {surface.kind === 'plain' ? (
              <PlaceholderWindow address={selected ? hostOf(selected.url) : null} />
            ) : (
              <img
                alt={surface.kind === 'start-page' ? t('lastState.startPagePicture') : ''}
                className="absolute inset-0 block h-full w-full object-cover object-top"
                data-resting-surface={surface.kind}
                src={surface.src}
              />
            )}
            <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[color:var(--accent)] text-[color:var(--on-accent)] shadow-[0_2px_12px_rgba(0,0,0,0.35)] transition-transform group-hover:scale-105">
                <Icon filled name="play" size="lg" />
              </span>
            </span>
          </span>
          <span className="grid gap-0.5 border-t border-[color:var(--sep)] px-3 py-2">
            {selected ? (
              <>
                <span className="truncate text-sm font-medium text-[color:var(--tx)]">
                  {selected.title || hostOf(selected.url)}
                </span>
                <span className="truncate text-xs text-[color:var(--tx3)]" title={selected.url}>
                  {selected.url}
                </span>
              </>
            ) : null}
            <span className="text-xs text-[color:var(--tx3)]">
                {seen ? t('lastState.seenAndInstruction', { seen, instruction }) : instruction}
            </span>
          </span>
        </button>

        {agent === null ? (
          <DirectSessionNotes
            canReset={directFace.data?.canReset === true}
            hasBrowser={directFace.data?.hasBrowser === true}
            session={directSession ?? 'personal'}
            threadId={threadId}
          />
        ) : agent.systemManaged ? (
          allowCookieImport && agent.browserEnabled === true && threadId ? (
            <div className="px-3 pb-3">
              <button
                className="admin-button admin-button-secondary admin-button-compact"
                onClick={() => setImportOpen(true)}
                onFocus={ChromeCookieImportDialog.preload}
                onPointerEnter={ChromeCookieImportDialog.preload}
                type="button"
              >
                {t('agent.importSelected')}
              </button>
            </div>
          ) : null
        ) : (
          <div className="px-3 pb-3">
            <AgentBrowserPanel agent={agent} heading={false} threadId={threadId} />
          </div>
        )}
      </div>
      {allowCookieImport && threadId && agent && importOpened ? (
        <Suspense fallback={null}>
          <ChromeCookieImportDialog
            agent={agent}
            onClose={() => setImportOpen(false)}
            open={importOpen}
            threadId={threadId}
          />
        </Suspense>
      ) : null}
    </div>
  )
}
