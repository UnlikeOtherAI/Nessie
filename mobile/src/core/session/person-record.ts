import type { MeResponse } from '../contract'
import { fieldsOf, readData, textOf } from '../navigation/read'
import type { SessionRequest } from './request'
import type { SessionStore } from './store'

export type Preferences = NonNullable<MeResponse['user']['preferences']>

/** The same record with other choices in it. The server's copy replaces it as soon as it answers. */
export const withPreferences = (me: MeResponse, patch: Preferences): MeResponse =>
  ({ ...me, user: { ...me.user, preferences: { ...me.user.preferences, ...patch } } })

/**
 * The record of the person who is signed in: read again, because they use
 * other devices too, and written when they choose something. A choice shows at
 * once, and returns to what it was when the server says no. Choices are saved
 * one after the other, so the answer to an earlier one never undoes a later.
 */
export class PersonRecord {
  private readonly waiting = new Set<Preferences>()
  private tail: Promise<unknown> = Promise.resolve()
  /** Counts what was chosen or saved. A record read before that is out of date when it arrives. */
  private written = 0

  constructor(private readonly store: SessionStore, private readonly request: SessionRequest) {}

  async read(): Promise<void> {
    const generation = this.store.session()?.generation
    if (generation === undefined) return
    const { written } = this
    const me = this.checked(await readData(this.request, '/api/auth/me'))
    if (written !== this.written) return
    // Most readings find nothing new, and then no screen is drawn again.
    if (JSON.stringify(me) !== JSON.stringify(this.store.session()?.me)) this.store.learnMe(generation, me)
  }

  /** Ends when the choice is saved. Fails after the old one is back. */
  save(patch: Preferences): Promise<void> {
    const session = this.store.session()
    if (!session) return Promise.reject(new Error('Nobody is signed in to save a choice for.'))
    const { generation, me } = session
    const { preferences = {} } = me.user
    const before = Object.fromEntries(
      Object.keys(patch).map(key => [key, preferences[key as keyof Preferences]])) as Preferences
    this.written += 1
    this.waiting.add(patch)
    this.store.learnMe(generation, withPreferences(me, patch))
    const saving = this.tail.then(() => this.send(generation, patch, before))
    // The next one runs whatever became of this one, and only the caller hears of a failure.
    this.tail = saving.catch(() => null)
    return saving
  }

  private async send(generation: string, patch: Preferences, before: Preferences): Promise<void> {
    try {
      const me = this.checked(
        await readData(this.request, '/api/auth/me/preferences', { method: 'PATCH', body: patch }))
      this.settle(generation, patch, me)
    } catch (error) {
      const current = this.store.session()
      this.settle(generation, patch, current?.generation === generation ? withPreferences(current.me, before) : null)
      throw error
    }
  }

  /** `learnMe` refuses the record of another person or team. */
  private settle(generation: string, patch: Preferences, me: MeResponse | null): void {
    this.written += 1
    this.waiting.delete(patch)
    if (me) this.store.learnMe(generation, [...this.waiting].reduce(withPreferences, me))
  }

  /** The ids are what the core relies on. Everything else in it is the server's own copy. */
  private checked(answer: unknown): MeResponse {
    const { user, context } = fieldsOf(answer)
    if (!textOf(fieldsOf(user).id) || !textOf(fieldsOf(context).organizationId)) {
      throw new Error('The server answered without a person.')
    }
    return answer as MeResponse
  }
}
