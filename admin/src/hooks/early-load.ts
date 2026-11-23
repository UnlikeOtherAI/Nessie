import type { ComponentType } from 'react'

type LoadedModule<Props> = { default: ComponentType<Props> }

/**
 * `lazy()` reads its loader's answer through `then`. An answer that calls back
 * at once lets the component render in the pass that asked for it. A promise
 * never does, not even a settled one: the component suspends, its fallback is
 * committed, and React then keeps a committed fallback up for 300 ms.
 */
const arrived = <Props,>(module: LoadedModule<Props>): Promise<LoadedModule<Props>> => ({
  then: (onArrived: (module: LoadedModule<Props>) => void) => { onArrived(module) },
  // `lazy()` is typed for a promise and calls nothing but `then`.
}) as unknown as Promise<LoadedModule<Props>>

/**
 * A `lazy()` loader that can be started before the component first renders.
 *
 *   const screen = earlyLoad(() => import('./Screen').then((m) => ({ default: m.Screen })))
 *   export const Screen = lazy(screen.load)
 *   export const preloadScreen = screen.preload
 *
 * One download however often it is asked for, and a component whose code has
 * arrived renders on its first pass, with no fallback. A start that fails is
 * forgotten, so a connection that dropped during an early start never becomes
 * the screen's error: the render that needs the code asks again.
 */
export const earlyLoad = <Props,>(load: () => Promise<LoadedModule<Props>>): {
  /** What `lazy()` calls when the component first renders. */
  load: () => Promise<LoadedModule<Props>>
  /** Start the download now. Safe to call repeatedly; a failure is the render's to report. */
  preload: () => void
} => {
  let request: Promise<LoadedModule<Props>> | undefined
  let loaded: LoadedModule<Props> | undefined
  const start = (): Promise<LoadedModule<Props>> => {
    request ??= load().then(
      (module) => {
        loaded = module
        return module
      },
      (error: unknown) => {
        request = undefined
        throw error
      },
    )
    return request
  }
  return {
    load: () => (loaded ? arrived(loaded) : start()),
    preload: () => { start().catch(() => undefined) },
  }
}
