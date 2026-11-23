import { lazy, type ComponentType, type LazyExoticComponent } from 'react'

/** A component whose code loads on first use, with a way to start that load early. */
export type LazyDoorway<Props> = LazyExoticComponent<ComponentType<Props>> & {
  /** Start loading now, so the code is there when a press opens the surface. Safe to call repeatedly. */
  preload: () => void
}

type Loaded<Props> = { default: ComponentType<Props> }

/**
 * A surface a person opens (a dialog, drawer, sheet, tab panel or card) whose
 * code stays out of the first download. Render it inside `Suspense`, only
 * while it is open, and call `preload` from its trigger's pointer-enter and
 * focus so a press finds the code already loaded.
 * See docs/standards/admin/first-load.md.
 *
 *   const AddContactsDialog = lazyDoorway(() =>
 *     import('./AddContactsDialog').then((module) => module.AddContactsDialog))
 *
 * Once the code has arrived the doorway renders on its first commit. Plain
 * `React.lazy` does not: it learns a promise's result a microtask late, so it
 * suspends even over a settled promise, commits the fallback, and React then
 * holds a committed fallback for about 300 ms. A preloaded dialog would open
 * 300 ms after its press. The loader below answers in the same tick instead.
 */
export const lazyDoorway = <Props,>(load: () => Promise<ComponentType<Props>>): LazyDoorway<Props> => {
  let loaded: Loaded<Props> | undefined
  let request: Promise<Loaded<Props>> | undefined
  const start = (): Promise<Loaded<Props>> => {
    request ??= load().then(
      (component) => {
        loaded = { default: component }
        return loaded
      },
      (error: unknown) => {
        // Forget a failed start, so the render that needs the code asks again.
        request = undefined
        throw error
      },
    )
    return request
  }
  const answer = (): PromiseLike<Loaded<Props>> => {
    const ready = loaded
    if (!ready) return start()
    // A thenable that calls back at once: React.lazy reads it without suspending.
    return {
      then: (resolve) => Promise.resolve(resolve ? resolve(ready) : (ready as never)),
    }
  }
  return Object.assign(lazy(answer as () => Promise<Loaded<Props>>), {
    // A failed preload is reported where the surface renders, not here.
    preload: () => { start().catch(() => undefined) },
  })
}

type IdleWindow = Window & { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number }

/**
 * Load doorways in the background once the browser is idle, so the surfaces a
 * person opens most are already there. For a short list of common ones, never
 * a whole feature.
 */
export const preloadWhenIdle = (...doorways: Array<{ preload: () => void }>): void => {
  if (typeof window === 'undefined') return
  const run = () => { for (const doorway of doorways) doorway.preload() }
  const idle = (window as IdleWindow).requestIdleCallback
  if (idle) idle.call(window, run, { timeout: 5000 })
  else window.setTimeout(run, 2000)
}
