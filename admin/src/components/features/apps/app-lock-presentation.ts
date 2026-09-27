import type {
  AppLockRecord,
  AppLockScope,
  AppLockState,
  AppSummaryRecord,
  LockedAppRecord,
} from '@nessie/schemas'

import { appText } from '../../../i18n/apps'
import i18n from '../../../i18n/i18n'
import { appDetailHref } from './app-card-presentation'

/**
 * An app's locks in words, for the app page's Manage › Lock and Company
 * connections' Locked apps — one vocabulary, so the two never describe the
 * same lock two ways.
 *
 * Every decision here is the server's: which locks are in force for the
 * viewer's organisation (`locks`) and which of them the viewer may set or lift
 * (`lockScopes`). This file only says them. A lock in force that the viewer
 * may not lift is still shown, with its control present and inert and a
 * sentence naming who can (plan R9, `InertGate`).
 */

/** A person's name through the people read, or null when it cannot name them. */
export type LockerName = (userId: string) => string | null

type LockedApp = AppLockState & Pick<AppSummaryRecord, 'managedByIntegration'>

/** How far each lock reaches — the first thing every lock line says. */
export const LOCK_SCOPE_SENTENCE: Record<AppLockScope, string> = {
  instance: appText('locks.scopeSentence.instance'),
  organization: appText('locks.scopeSentence.organization'),
}

export const LOCK_OPEN_SENTENCE = appText('locks.openSentence')

export const LOCK_CONSEQUENCE = appText('locks.consequence')

const SCOPE_AUDIENCE: Record<AppLockScope, string> = {
  instance: appText('locks.audience.instance'),
  organization: appText('locks.audience.organization'),
}

/** "12 Sept 2026", in the viewer's own locale. */
export const lockDateLabel = (iso: string | null): string | null => {
  if (!iso) return null
  const date = new Date(iso)
  return Number.isNaN(date.valueOf())
    ? null
    : date.toLocaleDateString(i18n.language, { day: 'numeric', month: 'short', year: 'numeric' })
}

/**
 * One lock in a sentence: how far it reaches, since when, and — where the
 * people read can name them — who set it. An instance lock never carries its
 * author (the server withholds a person from another organisation).
 */
export const lockSentence = (lock: AppLockRecord, nameOf: LockerName): string => {
  const since = lockDateLabel(lock.lockedAt)
  const by = lock.lockedBy ? nameOf(lock.lockedBy) : null
  return appText(`locks.sentence.${lock.scope}`, { datePart: since ? ` ${appText('locks.since', { date: since })}` : '', byPart: by ? ` ${appText('locks.by', { name: by })}` : '' })
}

/** "Lock for your organisation", "Unlock for every organisation". */
export const lockActionLabel = (scope: AppLockScope, locked: boolean): string =>
  appText(`locks.action.${locked ? 'unlock' : 'lock'}.${scope}`, { audience: SCOPE_AUDIENCE[scope] })

/** Who may lift a lock the viewer may not: the sentence an inert control carries. */
export const heldLockReason = (app: Pick<AppSummaryRecord, 'managedByIntegration'>, scope: AppLockScope): string => {
  if (app.managedByIntegration) return appText('locks.held.integration')
  return scope === 'instance'
    ? appText('locks.held.instance')
    : appText('locks.held.organization')
}

export type LockAction = { label: string; locked: boolean; scope: AppLockScope }

export type HeldLock = { label: string; reason: string; scope: AppLockScope }

const isLocked = (app: LockedApp, scope: AppLockScope): boolean =>
  app.locks.some((lock) => lock.scope === scope)

/** The viewer's own controls: one per lock they may change, each saying which way it goes. */
export const lockActions = (app: LockedApp): LockAction[] =>
  app.lockScopes.map((scope) => {
    const locked = isLocked(app, scope)
    return { label: lockActionLabel(scope, locked), locked, scope }
  })

/** Locks in force that are somebody else's to lift, each with who that is. */
export const heldLocks = (app: LockedApp): HeldLock[] =>
  app.locks
    .filter((lock) => !app.lockScopes.includes(lock.scope))
    .map((lock) => ({
      label: lockActionLabel(lock.scope, true),
      reason: heldLockReason(app, lock.scope),
      scope: lock.scope,
    }))

export type LockControlModel = {
  actions: LockAction[]
  /** What a lock means for members, said once when any is in force. */
  consequence: string | null
  held: HeldLock[]
  lines: string[]
  /** Why there is nothing to press at all — an app a product manages. */
  unavailable: string | null
}

/** Manage › Lock: what holds the app, what the viewer can change, and who can change the rest. */
export const lockControlModel = (app: LockedApp, nameOf: LockerName): LockControlModel => {
  const lines = app.locks.length > 0
    ? app.locks.map((lock) => lockSentence(lock, nameOf))
    : [LOCK_OPEN_SENTENCE]
  const actions = lockActions(app)
  return {
    actions,
    consequence: app.locks.length > 0 ? LOCK_CONSEQUENCE : null,
    held: heldLocks(app),
    lines,
    unavailable: actions.length === 0 && app.locks.length === 0
      ? app.managedByIntegration
        ? appText('locks.unavailable.integration')
        : appText('locks.unavailable.organization')
      : null,
  }
}

const accountsLine = (count: number): string | null =>
  count === 0 ? null : appText('locks.accountsConnected', { count })

export type LockedAppRowModel = {
  /** The app's own page, where its Lock lives. */
  href: string
  held: HeldLock[]
  lines: string[]
  title: string
  /** Only lifting: a row lists locks in force, so every action here unlocks. */
  unlock: LockAction[]
}

/** One row of Company connections › Locked apps. */
export const lockedAppRow = (app: LockedAppRecord, nameOf: LockerName): LockedAppRowModel => {
  const accounts = accountsLine(app.connectionCount)
  return {
    held: heldLocks(app),
    href: appDetailHref(app),
    lines: [
      ...app.locks.map((lock) => lockSentence(lock, nameOf)),
      ...(accounts ? [accounts] : []),
    ],
    title: app.displayName,
    unlock: lockActions(app).filter((action) => action.locked),
  }
}
