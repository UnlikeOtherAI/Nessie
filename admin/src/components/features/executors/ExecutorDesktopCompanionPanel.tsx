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
  type ExecutorCompanionStatus,
  type ExecutorCompanionStatusResponse,
  type ExecutorMenuBarCompanion,
} from '../../../lib/executor-companion'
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

export const ExecutorDesktopCompanionPanel = ({
  executorId,
}: ExecutorDesktopCompanionPanelProps) => {
  const { desktopPlatform } = useShellEnvironment()
  const { t } = useTranslation('computerPage')
  const [companion, setCompanion] = useState<ExecutorCompanionStatusResponse | null>(null)
  const [status, setStatus] = useState<ExecutorCompanionStatus | null>(null)
  const [busy, setBusy] = useState<CompanionAction | null>(null)
  const [failure, setFailure] = useState<{ message: string | null } | null>(null)
  const error = failure ? failure.message ?? t('companion.actionFailed') : null
  const activeExecutorId = executorId

  useEffect(() => {
    if (desktopPlatform === null) return
    let current = true
    setStatus(null)

    setFailure(null)
    void executorCompanionStatus()
      .then((response) => {
        if (!current) return
        setCompanion(response)
        const nextStatus = activeExecutorId
          ? response.executors.find((entry) => entry.executorId === activeExecutorId) ?? null
          : null
        setStatus(nextStatus)

      })
      .catch((cause: unknown) => {
        if (current) {
          setCompanion(null)
          setFailure({ message: failureMessage(cause) })
        }
      })
    return () => {
      current = false
    }
  }, [activeExecutorId, desktopPlatform])

  const openMenuBarApp = async () => {
    setBusy('menuBar')
    setFailure(null)
    try {
      await openExecutorMenuBarApp()
    } catch (cause) {
      setFailure({ message: failureMessage(cause) })
    } finally {
      setBusy(null)
    }
  }

  if (desktopPlatform === null) return null
  if (!companion) {
    return error ? (
      <section className="grid gap-2">
        <h2 className="text-sm font-semibold text-[color:var(--tx)]">{t('companion.title')}</h2>
        <p className="text-xs text-[color:var(--danger-text)]">{error}</p>
      </section>
    ) : null
  }

  const controls = offersControls(companion.availability)
  if (!controls) return <AvailabilityCard status={companion} />
  const menuBar = companion.menuBar ?? NO_MENU_BAR_COMPANION
  const menuBarSection = menuBar.openable ? (
    <MenuBarSection busy={busy} menuBar={menuBar} onOpen={() => void openMenuBarApp()} />
  ) : null
  if (!activeExecutorId) {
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
          </section>
        ) : null}
      </>
    )
  }

  const run = async (
    actionName: CompanionAction,
    action: () => Promise<ExecutorCompanionStatus>,
  ) => {
    setBusy(actionName)
    setFailure(null)
    try {
      const nextStatus = await action()
      setStatus(nextStatus)

    } catch (cause) {
      setFailure({ message: failureMessage(cause) })
    } finally {
      setBusy(null)
    }
  }

  const forget = async () => {
    setBusy('forget')
    setFailure(null)
    try {
      await forgetExecutorWithCompanion(activeExecutorId)
      setStatus(null)

      setCompanion((current) => current ? {
        ...current,
        executors: current.executors.filter((entry) => entry.executorId !== activeExecutorId),
      } : current)
    } catch (cause) {
      setFailure({ message: failureMessage(cause) })
    } finally {
      setBusy(null)
    }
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
                <button className="admin-button admin-button-secondary" disabled={busy !== null} onClick={() => void run('stop', () => stopExecutorWithCompanion(activeExecutorId))} type="button">{busy === 'stop' ? t('companion.stopping') : t('companion.stop')}</button>
              ) : status.daemonStatus === 'stopping' ? (
                <span className="text-xs text-[color:var(--tx3)]">{t('companion.waitingToStop')}</span>
              ) : (
                <button className="admin-button admin-button-secondary" disabled={busy !== null} onClick={() => void run('start', () => startExecutorWithCompanion(activeExecutorId))} type="button">{busy === 'start' ? t('companion.starting') : t('companion.start')}</button>
              )}
            </div>
            <p className="text-xs text-[color:var(--tx3)]">
              {t(menuBar.openable ? 'companion.settings.menuBarApp' : 'companion.settings.desktop')}
            </p>
            <div className="grid gap-1 border-t border-[color:var(--sep)] pt-3">
              <button
                className="admin-button admin-button-secondary w-fit"
                disabled={busy !== null}
                onClick={() => void forget()}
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

        {error ? <p className="text-xs text-[color:var(--danger-text)]">{error}</p> : null}
      </section>
    </>
  )
}
