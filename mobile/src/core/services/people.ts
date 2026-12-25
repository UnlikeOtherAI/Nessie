import type { AppCore } from '../navigation/app-core'
import type { KeyValueStore } from '../navigation/storage'
import type { SessionChange } from '../session/store'
import type { Report } from './pulse'

export const PEOPLE_KEY = 'nessie.core.people.v1'

type Parts = {
  storage: KeyValueStore
  /** Takes away everything this device keeps of a person besides their session. */
  forget(userId: string): Promise<void>
  /** Takes away what the device keeps without knowing whose it is. */
  forgetShared(): Promise<void>
  /** Ends the notifications of a session that can no longer ask the server for it. */
  silence(): Promise<void>
  report: Report
}

const idsIn = (json: string | null): string[] => {
  if (json === null) return []
  const value = JSON.parse(json) as unknown
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && id !== '') : []
}

/**
 * Who signed in on this device and has not left it, the last one first. A
 * person leaves by signing out, when the server ends their session for good,
 * and when their account is no longer among the device's: found out at the
 * next start when the app was closed in between. Then what the device keeps
 * for them goes, and nobody else's. Only their ids are written down, and only
 * until then.
 */
export class PeopleHere {
  private store: Pick<AppCore['store'], 'accounts' | 'session' | 'subscribe'> | null = null
  /** One change at a time, in the order they happened. */
  private queue: Promise<void> = Promise.resolve()
  /** Somebody's screens were open since the app started. */
  private opened = false

  constructor(private readonly parts: Parts) {}

  attach({ store }: { store: Pick<AppCore['store'], 'accounts' | 'session' | 'subscribe'> }): void {
    this.store = store
    store.subscribe(change => this.follow(change))
  }

  /** This person has left the device, whatever its list of accounts still says. */
  left = (userId: string): void => {
    this.next(async () => {
      // They came back before this was their turn. What the device keeps now is theirs again.
      if (this.store?.session()?.me.user.id === userId) return
      await this.parts.forget(userId)
      // Written last: what could not be taken away now is tried again at the next start.
      const rest = (await this.read()).filter(id => id !== userId)
      await this.write(rest)
      if (!rest.length) await this.parts.forgetShared()
    })
  }

  private follow({ previous, next }: SessionChange): void {
    const before = previous.phase === 'signed-in' ? previous.session.me.user.id : null
    if (next.phase === 'signed-in') {
      const { id } = next.session.me.user
      this.opened = true
      if (id !== before) this.arrived(id)
    } else if (next.phase === 'signed-out' || next.phase === 'refused') {
      if (before !== null || !this.opened) {
        this.next(async () => {
          if (!this.store?.session() && (await this.read()).length) await this.parts.silence()
        })
      }
      if (before !== null) this.left(before)
      else if (next.phase === 'signed-out') this.next(() => this.sweep())
      // The app starts with the last person, and only their account can be the one that was refused.
      else if (!this.opened) this.next(async () => { const [last] = await this.read(); if (last) this.left(last) })
    }
  }

  private arrived(userId: string): void {
    this.next(async () => {
      const others = (await this.read()).filter(id => id !== userId)
      await this.write([userId, ...others])
      if (others.length) await this.sweep()
    })
  }

  /** Looks for the ones whose account has gone from the device. Without the server's answer nobody has. */
  private async sweep(): Promise<void> {
    const people = await this.read()
    if (!this.store || !people.length) return
    const here = new Set<string>((await this.store.accounts()).map(({ user }) => user.id))
    for (const id of people) {
      // Somebody may have signed in while the server was asked.
      if (!here.has(id) && this.store.session()?.me.user.id !== id) this.left(id)
    }
  }

  private async read(): Promise<string[]> { return idsIn(await this.parts.storage.getItem(PEOPLE_KEY)) }

  private write(people: string[]): Promise<void> {
    return people.length ? this.parts.storage.setItem(PEOPLE_KEY, JSON.stringify([...new Set(people)]))
      : this.parts.storage.removeItem(PEOPLE_KEY)
  }

  private next(run: () => Promise<void>): void {
    this.queue = this.queue.then(run).catch(this.parts.report)
  }
}
