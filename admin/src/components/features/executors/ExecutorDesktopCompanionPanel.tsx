import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  executorCompanionStatus,
  forgetExecutorWithCompanion,
  NO_MENU_BAR_COMPANION,
  openExecutorMenuBarApp,
  startExecutorWithCompanion,
  stopExecutorWithCompanion,
  type ExecutorCompanionAvailability,
  type ExecutorCompanionStatusResponse,
  type ExecutorMenuBarCompanion,
} from '../../../lib/executor-companion'
import { FormError } from '../../shared/FormActions'
import { QueryState } from '../../shared/QueryState'
import { companionStatusWords } from '../../../lib/status-sentences'
import { useShellEnvironment } from '../../../providers/ShellEnvironmentProvider'

type ExecutorDesktopCompanionPanelProps = {
  executorId?: string
}

/** What the shell said went wrong, or null when it gave no words of its own. */
const failureMessage = (cause: unknown): string | null => {
  if (typeof cause === 'string') return cause
  if (cause instanceof Error) return cause.message
  if (cause && typeof cause === 'object' && 'message' in cause
    && typeof cause.message === 'string') return cause.message
  return null
}

type CompanionAction = 'forget' | 'menuBar' | 'start' | 'stop'

/**
 * Nessie Desktop ships the Nessie Computer menu bar app inside its own bundle,
 * so a Mac needs no second download to run an executor. Once that app is
 * supervising the daemon it owns this Mac: Desktop says so and offers the way
 * across rather than a start button that would race it for the daemon lease.
 */
const MENU_BAR_SUPERVISING_KEY = 'companion.menuBar.supervising'

/** Availability states that still put pairing and daemon controls on screen. */
const offersControls = (availability: ExecutorCompanionAvailability): boolean =>
  availability === 'available' || availability === 'workspace_only'

/**
 * One card carrying the shell's own answer about this device. `reason` is
 * written by the companion — it names the remedy and carries no local path or
 * secret — so the admin renders it verbatim rather than restating a guess about
 * why the person's computer cannot run sandboxed work.
 */
const AvailabilityCard = ({ status }: { status: ExecutorCompanionStatusResponse }) => {
  const { t } = useTranslation('computerPage')
  return (
    <section className="grid gap-2">
      <h2 className="text-sm font-semibold text-[color:var(--tx)]">
        {t(status.availability === 'workspace_only' ? 'companion.workspaceOnlyTitle' : 'companion.title')}
      </h2>
      <p className="text-xs text-[color:var(--tx3)]">{status.reason}</p>
    </section>
  )
}

/**
 * The doorway to the menu bar app. It is offered whether or not this Mac has a
 * Desktop pairing, because a person who wants the menu bar app is exactly the
 * person who has not paired one here — and the app Desktop ships is the one they
 * would otherwise go and download.
 */
const MenuBarSection = ({
  busy,
  menuBar,
  onOpen,
}: {
  busy: CompanionAction | null
  menuBar: ExecutorMenuBarCompanion
  onOpen: () => void
}) => {
  const { t } = useTranslation('computerPage')
  return (
    <div className="grid gap-1">
      <button
        className="admin-button admin-button-secondary w-fit"
        disabled={busy !== null}
        onClick={onOpen}
        type="button"
      >
        {busy === 'menuBar' ? t('companion.menuBar.opening') : t('companion.menuBar.open')}
      </button>
      <p className="text-xs text-[color:var(--tx3)]">
        {t(menuBar.supervising ? MENU_BAR_SUPERVISING_KEY : 'companion.menuBar.choose')}
      </p>
    </div>
  )
}

type CompanionRead =
  | { kind: 'pending' }
  | { kind: 'ready'; data: ExecutorCompanionStatusResponse }
  | { kind: 'failed'; message: string | null }

export const ExecutorDesktopCompanionPanel = ({ executorId }: ExecutorDesktopCompanionPanelProps) => {
  const { desktopPlatform } = useShellEnvironment()
  if (desktopPlatform === null) return null
  return <DesktopCompanion key={desktopPlatform + ':' + executorId} executorId={executorId} />
}

const DesktopCompanion = ({ executorId }: ExecutorDesktopCompanionPanelProps) => {
  const { t } = useTranslation('computerPage')
  const [read, setRead] = useState<CompanionRead>({ kind: 'pending' })
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState<CompanionAction | null>(null)
  const [failure, setFailure] = useState<{ action: CompanionAction; message: string | null } | null>(null)

  const refresh = () => {
    setRead({ kind: 'pending' })
    setAttempt(previous => previous + 1)
  }

  // Stop can time out after the shell sent the signal. Only read status
  // again while it is stopping. Never repeat a command or a confirmation.
  useEffect(() => {
    let current = true
    let timer: number | undefined
    const check = async () => {
      try {
        const data = await executorCompanionStatus()
        if (!current) return
        const state = data.executors.find(entry => entry.executorId === executorId)?.daemonStatus
        setRead({ kind: 'ready', data })
        if (state === 'stopping') timer = window.setTimeout(() => void check(), 3_000)
        if (state === 'stopped') setFailure(previous => previous?.action === 'stop' ? null : previous)
      } catch (cause) {
        if (current) setRead({ kind: 'failed', message: failureMessage(cause) })
      }
    }
    void check()
    return () => {
      current = false
      window.clearTimeout(timer)
    }
  }, [attempt, executorId])

  const run = async (action: CompanionAction, command: () => Promise<unknown>) => {
    setBusy(action)
    setFailure(null)
    try {
      await command()
    } catch (cause) {
      setFailure({ action, message: failureMessage(cause) })
    } finally {
      refresh()
      setBusy(null)
    }
  }

  if (read.kind !== 'ready') {
    const errorLabel = read.kind === 'failed' ? read.message : null
    return (
      <section className="grid gap-2">
        <h2 className="text-sm font-semibold text-[color:var(--tx)]">{t('companion.title')}</h2>
        <QueryState className="py-2" loadingVariant="detail" loadingLabel={t('companion.title')}
          errorLabel={errorLabel ?? t('companion.actionFailed')}
          query={{ isLoading: read.kind === 'pending', isError: read.kind === 'failed', refetch: refresh }}>
          {() => null}
        </QueryState>
      </section>
    )
  }

  const companion = read.data
  const status = companion.executors.find(entry => entry.executorId === executorId)
  const error = failure ? failure.message ?? t('companion.actionFailed') : null
  const controls = offersControls(companion.availability)
  if (!controls) return <AvailabilityCard status={companion} />
  const menuBar = companion.menuBar ?? NO_MENU_BAR_COMPANION
  const menuBarSection = menuBar.openable ? (
    <MenuBarSection busy={busy} menuBar={menuBar} onOpen={() => void run('menuBar', openExecutorMenuBarApp)} />
  ) : null
  if (!executorId) {
    const availabilityCard = companion.availability === 'workspace_only'
      ? <AvailabilityCard status={companion} />
      : null
    if (!availabilityCard && !menuBarSection) return null
    return (
      <>
        {availabilityCard}
        {menuBarSection ? (
          <section className="grid gap-3">
            <h2 className="text-sm font-semibold text-[color:var(--tx)]">{t('companion.menuBar.title')}</h2>
            {menuBarSection}
            <FormError>{error}</FormError>
          </section>
        ) : null}
      </>
    )
  }

  return (
    <>
      {companion.availability === 'workspace_only' ? <AvailabilityCard status={companion} /> : null}
      <section className="grid gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[color:var(--tx)]">{t('companion.title')}</h2>
          <p className="mt-1 text-xs text-[color:var(--tx3)]">
            {t('companion.intro')}
          </p>
        </div>

        {menuBarSection}

        {status ? (
          <div className="grid gap-3">
            <p className="text-xs text-[color:var(--tx2)]">
              {t('companion.stateLabel')} <span className="font-semibold text-[color:var(--tx)]">{companionStatusWords(status.daemonStatus)}</span>
              {' · '}{t('companion.folderLabel')} <span className="font-semibold text-[color:var(--tx)]">{status.workspaceLabel}</span>
            </p>
            {status.daemonStatus === 'awaiting_confirmation' ? (
              <p className="text-xs text-[color:var(--tx3)]">
                {t('companion.finishConnecting')}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {menuBar.supervising ? (
                <span className="text-xs text-[color:var(--tx3)]">{t(MENU_BAR_SUPERVISING_KEY)}</span>
              ) : status.daemonStatus === 'running' ? (
                <button className="admin-button admin-button-secondary" disabled={busy !== null} onClick={() => void run('stop', () => stopExecutorWithCompanion(executorId))} type="button">{busy === 'stop' ? t('companion.stopping') : t('companion.stop')}</button>
              ) : status.daemonStatus === 'stopping' ? (
                <span className="text-xs text-[color:var(--tx3)]">{t('companion.waitingToStop')}</span>
              ) : status.daemonStatus === 'stopped' ? (
                <button className="admin-button admin-button-secondary" disabled={busy !== null} onClick={() => void run('start', () => startExecutorWithCompanion(executorId))} type="button">{busy === 'start' ? t('companion.starting') : t('companion.start')}</button>
              ) : null}
            </div>
            <p className="text-xs text-[color:var(--tx3)]">
              {t(menuBar.openable ? 'companion.settings.menuBarApp' : 'companion.settings.desktop')}
            </p>
            <div className="grid gap-1 border-t border-[color:var(--sep)] pt-3">
              <button
                className="admin-button admin-button-secondary w-fit"
                disabled={busy !== null || status.daemonStatus === 'stopping'}
                onClick={() => void run('forget', () => forgetExecutorWithCompanion(executorId))}
                type="button"
              >
                {busy === 'forget' ? t('companion.forgetting') : t('companion.forget')}
              </button>
              <p className="text-xs text-[color:var(--tx3)]">
                {t('companion.forgetNote')}
              </p>
            </div>
          </div>
        ) : (
          <p className="text-xs text-[color:var(--tx3)]">{t('companion.notPaired')}</p>
        )}

        <FormError>{error}</FormError>
      </section>
    </>
  )
}
