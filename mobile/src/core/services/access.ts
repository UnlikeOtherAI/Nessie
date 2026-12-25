import type { BillingAccess } from '@nessie/schemas/billing-access'
import {
  billingAccessDismissalKey, billingAccessView, billingAttentionCoveredBy, type BillingAccessView,
} from '../../../../admin/src/facades/billing/access-view'
import type { CoreService } from '../contract'
import type { AppCore } from '../navigation/app-core'
import { fieldsOf, readData, textOf } from '../navigation/read'
import type { KeyValueStore } from '../navigation/storage'
import type { AccessGate } from './index'
import { startPulse, type Front, type Pulse, type Report } from './pulse'

const ACCESS = '/api/v1/billing-platform/billing/access'
export const ACCESS_MS = 30_000
/** The reminder this person closed. It names them and their organisation, so it leaves with them (`people.ts`). */
const closedKey = (userId: string): string => `nessie.billing.access.dismissed.${userId}`

const STATUSES = ['paid', 'agreement', 'transition', 'renewal_grace', 'payment_required'] as const
const REASONS = [
  'setup_required', 'transition_ended', 'payment_required', 'payment_action_required', 'card_expired',
] as const

/**
 * What a screen says about access, as keys under `access.` in
 * `RequiredApps.xcstrings`. `BillingHold.swift` and `BillingHold.kt` put them
 * into words, and the time into the words' own form.
 */
export type AccessNotice = {
  title: string
  body: readonly string[]
  /** A billing manager's one action. Everyone else asks an admin. */
  action: string | null
  deadline: string | null
  dismissible: boolean
  /** The kinds of billing alert that say the same, so the list leaves them out. */
  covers: readonly string[]
}

/** Not the shared schema: it refuses a field it does not know, and an installed app meets newer servers. */
const accessIn = (answer: unknown): BillingAccess => {
  const { access, can_manage_billing, consumables, manager_reason, subject } = fieldsOf(answer)
  const { allowed, deadline, status } = fieldsOf(access)
  if (typeof allowed !== 'boolean') throw new Error('The answer about access says neither yes nor no.')
  const until = textOf(deadline) || null
  const known = STATUSES.find(one => one === status)
  if (until === null && (known === 'transition' || known === 'renewal_grace')) {
    throw new Error('The answer about access names a deadline without a time.')
  }
  const { organisation_id, user_id } = fieldsOf(subject)
  return {
    schema_version: 1, generated_at: '',
    subject: { product: 'nessie', organisation_id: textOf(organisation_id), team_id: null, user_id: textOf(user_id) },
    can_manage_billing: can_manage_billing === true,
    access: { allowed, status: known ?? (allowed ? 'paid' : 'payment_required'), deadline: until },
    // Only a plain no says that the credits have run out.
    consumables: { available: fieldsOf(consumables).available !== false },
    manager_reason: REASONS.find(one => one === manager_reason) ?? null,
  }
}

type Parts = {
  front: Front
  report: Report
  storage: KeyValueStore
  /** This app comes from Apple's store, where Nessie sells nothing (App Store rule 3.1.1). */
  appStore: boolean
}

/**
 * Whether UOA lets the organisation use Nessie now, and what is worth a
 * reminder before it no longer does. Only UOA's own answer holds access: a
 * check that fails pauses nothing, and the last answer stands.
 */
export class AccessWatch implements AccessGate {
  private core: Pick<AppCore, 'chrome'> | null = null
  private state: BillingAccess | null = null
  private userId: string | null = null
  private answer: string | null = null
  /** The news whose reminder the person closed. Undefined until it is read, and no reminder shows before that. */
  private closed: string | null | undefined
  private pulse: Pulse | null = null
  private readonly listeners = new Set<() => void>()

  constructor(private readonly parts: Parts) {}

  attach(core: Pick<AppCore, 'chrome'>): void { this.core = core }

  held = (): string | null => this.answer

  changes = (listener: () => void): void => { this.listeners.add(listener) }

  again = (): void => { this.pulse?.again() }

  /** The person has read the reminder. It returns with other news, and one with a date the next day. */
  dismiss = (): void => {
    const news = this.news()
    if (!news?.view.dismissible) return
    this.close(news.key)
    this.draw()
  }

  /** The person has left this device. */
  forget = (userId: string): Promise<void> => this.parts.storage.removeItem(closedKey(userId))

  readonly service: CoreService = { name: 'access', start: context => {
    const { auth, user } = context.session().me
    // Nobody but UOA has a subscription to hold.
    if (auth.providerType !== 'uoa') return () => {}
    const { front, report } = this.parts
    this.userId = user.id
    const pulse = startPulse({
      context, front, report, every: ACCESS_MS,
      run: async wanted => {
        const [state, closed] = await Promise.all([
          readData(context.request, ACCESS).then(accessIn), this.recall(user.id),
        ])
        if (!wanted()) return
        this.state = state
        if (this.closed === undefined) this.closed = closed
        this.draw()
      },
    })
    this.pulse = pulse
    return () => {
      pulse.stop()
      if (this.pulse !== pulse) return
      this.pulse = null
      this.state = null
      this.userId = null
      this.closed = undefined
      this.draw()
    }
  } }

  private async recall(userId: string): Promise<string | null> {
    if (this.closed !== undefined) return this.closed
    return this.parts.storage.getItem(closedKey(userId)).catch((error: unknown) => {
      this.parts.report(error)
      return null
    })
  }

  private news(): { view: BillingAccessView; key: string; state: BillingAccess } | null {
    const { state } = this
    const view = state && billingAccessView(state)
    return state && view
      ? { view, state, key: billingAccessDismissalKey(state, view.kind, new Date(this.parts.front.clock.now())) } : null
  }

  private draw(): void {
    const news = this.news()
    // What was closed belongs to its news and goes with it.
    if (this.state && this.closed && this.closed !== news?.key) this.close(null)
    const notice = news ? JSON.stringify(this.notice(news.state, news.view)) : ''
    const paused = news?.view.kind === 'paused'
    const closed = news?.view.dismissible === true && this.closed === news.key
    // While access is held the billing page, which a manager may still open, says why.
    this.core?.chrome.tell({ billingReminder: paused || closed ? '' : notice, billingHold: paused ? notice : '' })
    this.learn(paused ? notice : null)
  }

  /** An app that sells nothing says where payment happens, and its button shows the plan. */
  private notice(state: BillingAccess, view: BillingAccessView): AccessNotice {
    const elsewhere = view.action !== null && this.parts.appStore
    const covers = billingAttentionCoveredBy(state, view)
    return {
      title: view.title,
      body: elsewhere ? ['appStore', ...(view.kind === 'paused' ? ['workSaved'] : [])]
        : [view.body, ...(view.extra ? [view.extra] : [])],
      action: elsewhere ? 'viewBilling' : view.action,
      deadline: state.access.deadline,
      dismissible: view.dismissible,
      // Those words leave out that the credits are gone too, so its own alert stays.
      covers: elsewhere && view.kind !== 'credits' ? covers.filter(kind => kind !== 'credits_exhausted') : covers,
    }
  }

  private close(key: string | null): void {
    this.closed = key
    if (this.userId === null) return
    const { report, storage } = this.parts
    const at = closedKey(this.userId)
    void (key === null ? storage.removeItem(at) : storage.setItem(at, key)).catch(report)
  }

  private learn(answer: string | null): void {
    if (answer === this.answer) return
    this.answer = answer
    for (const listener of [...this.listeners]) listener()
  }
}
