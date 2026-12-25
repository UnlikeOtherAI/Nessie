import AsyncStorage from '@react-native-async-storage/async-storage'

const PREFIX = 'nessie.admin-host:'

type Persist = { save(key: string, value: string): void; remove(keys: string[]): void }

/** Web Storage reads are synchronous, so everything lives in memory and is written behind. */
class HostStorage {
  private values = new Map<string, string>()

  constructor(private readonly persist?: Persist) {}

  get length(): number {
    return this.values.size
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    const text = String(value)
    if (this.values.get(key) === text) return
    this.values.set(key, text)
    this.persist?.save(key, text)
  }

  removeItem(key: string): void {
    if (this.values.delete(key)) this.persist?.remove([key])
  }

  clear(): void {
    const keys = [...this.values.keys()]
    this.values.clear()
    if (keys.length) this.persist?.remove(keys)
  }

  /** Replaces what is held without writing anything. */
  fill(entries: Iterable<readonly [string, string]>): void {
    this.values = new Map(entries)
  }
}

let scope: string | null = null
let priming = 0
let report: (error: unknown) => void = () => undefined
const failed = (error: unknown): void => report(error)
const named = (key: string): string => `${PREFIX}${scope}:${key}`

export const hostLocalStorage = new HostStorage({
  save: (key, value) => { if (scope) void AsyncStorage.setItem(named(key), value).catch(failed) },
  remove: keys => { if (scope) void AsyncStorage.multiRemove(keys.map(named)).catch(failed) },
})

/** Kept until the person or the team changes, as a tab would keep it. Never written to the device. */
export const hostSessionStorage = new HostStorage()

export const reportStorageFaults = (listener: (error: unknown) => void): void => { report = listener }

/** The person has left this device: what their screens kept in any of their teams goes with them. */
export async function forgetStorage(userId: string): Promise<void> {
  const own = `${userId}/`
  if (scope?.startsWith(own)) {
    scope = null
    hostLocalStorage.fill([])
    hostSessionStorage.fill([])
  }
  const keys = (await AsyncStorage.getAllKeys()).filter(key => key.startsWith(PREFIX + own))
  if (keys.length) await AsyncStorage.multiRemove(keys)
}

/** Which person in which team the stored values belong to. */
export const storageScope = (me: {
  user: { id: string }; context: { organizationId: string; teamId: string }
}): string => [me.user.id, me.context.organizationId, me.context.teamId].join('/')

/**
 * Loads one person's values in one team. It must finish before the controllers mount: they read a
 * preference while they render. A later call for the same scope keeps what is held.
 */
export async function primeStorage(next: string): Promise<void> {
  const turn = ++priming
  if (scope === next) return
  scope = null
  hostLocalStorage.fill([])
  hostSessionStorage.fill([])
  const prefix = `${PREFIX}${next}:`
  const entries: Array<readonly [string, string]> = []
  try {
    const keys = (await AsyncStorage.getAllKeys()).filter(key => key.startsWith(prefix))
    for (const [key, value] of await AsyncStorage.multiGet(keys)) {
      if (value !== null) entries.push([key.slice(prefix.length), value])
    }
  } catch (error) {
    // A screen without its remembered preferences still works, and the next write is tried again.
    failed(error)
  }
  if (turn !== priming) return
  scope = next
  hostLocalStorage.fill(entries)
}
