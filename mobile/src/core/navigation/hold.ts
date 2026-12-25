import { pathnameOf } from './address'
import type { Admittance } from './grants'
import { topOf, type NavState } from './reducer'

/** The screen that says why access is held. It belongs to no visit (`BillingHold.swift`, `BillingHold.kt`). */
export const HOLD_SCREEN = 'screen-hold'
const HOLD_ADDRESS = '/billing-hold'
/** Where a manager brings access back, so it stays open. */
const BILLING = '/admin/billing'

/** What the shell draws in front of the open screen: that screen's session, and what to say as JSON. */
export type Hold = { owner: string; access: string }

/**
 * Stands in front of every screen but billing while UOA holds the
 * organisation's access. The history beneath stays as it is, so a person goes
 * on where they were as soon as access is back.
 */
export class AccessHold {
  private current: Hold | null = null
  private readonly listeners = new Set<() => void>()

  /** `held` is what to say while UOA holds access, and null otherwise (`services/access.ts`). */
  constructor(private readonly held: () => string | null) {}

  getState = (): Hold | null => this.current

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** The session it needs, next to those of the screens. */
  needs(state: NavState): readonly Admittance[] {
    const path = pathnameOf(topOf(state)?.address ?? '/')
    const paying = path === BILLING || path.startsWith(`${BILLING}/`)
    return this.held() === null || paying ? [] : [{ key: HOLD_SCREEN, path: HOLD_ADDRESS }]
  }

  draw(state: NavState, owner: (key: string) => string | null): void {
    const access = this.held()
    const session = this.needs(state).length > 0 ? owner(HOLD_SCREEN) : null
    this.show(access !== null && session !== null ? { owner: session, access } : null)
  }

  /** The session it belonged to has ended. */
  end(): void { this.show(null) }

  private show(next: Hold | null): void {
    if (next?.owner === this.current?.owner && next?.access === this.current?.access) return
    this.current = next
    for (const listener of [...this.listeners]) listener()
  }
}
