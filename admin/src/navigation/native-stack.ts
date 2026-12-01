// The native stack handoff: an installed iPhone shell that advertises
// `nativeStack` draws every screen in one system navigation controller, and a
// web screen is one more screen in it. The shell owns the motion between two
// screens, so the page never slides its own layers there. Instead it holds the
// outgoing layer on screen, tells the shell which layer follows, and swaps
// only when the shell says it has taken its picture of the outgoing one.
//
// Rulebook: docs/navigation/native-shell.md → "Native stack".

import { useSyncExternalStore } from 'react'
import { NATIVE_SHELL_INFO_EVENT, supportsNativeStack } from '../lib/native-shell'

export type NativeStackChange = {
  direction: 'back' | 'forward'
  from: string
  to: string
}

type NativeStackWindow = Window & {
  ReactNativeWebView?: { postMessage: (data: string) => void }
  __nessieStackCommit?: (id: number) => void
}

/** The page stops waiting for the shell after this long and swaps by itself. */
export const NATIVE_STACK_COMMIT_TIMEOUT_MS = 320

let nextChangeId = 0
const waiting = new Map<number, () => void>()

const post = (message: Record<string, unknown>): void => {
  if (typeof window === 'undefined') return
  ;(window as NativeStackWindow).ReactNativeWebView?.postMessage(JSON.stringify(message))
}

const commit = (id: number): void => {
  const run = waiting.get(id)
  if (!run) return
  waiting.delete(id)
  run()
}

const installCommit = (): void => {
  if (typeof window === 'undefined') return
  const target = window as NativeStackWindow
  if (!target.__nessieStackCommit) target.__nessieStackCommit = commit
}

/**
 * Announce a layer change and wait for the shell before `swap` runs. `swap`
 * runs exactly once: on the shell's commit, on the timeout, or never if the
 * returned cancel is called first (a newer change superseded this one).
 */
export const requestNativeStackChange = (change: NativeStackChange, swap: () => void): (() => void) => {
  installCommit()
  nextChangeId += 1
  const id = nextChangeId
  let timer: ReturnType<typeof setTimeout> | undefined
  const settle = (): void => {
    if (timer !== undefined) clearTimeout(timer)
    waiting.delete(id)
  }
  waiting.set(id, () => {
    settle()
    swap()
    announceNativeStackPainted({ id })
  })
  timer = setTimeout(() => commit(id), NATIVE_STACK_COMMIT_TIMEOUT_MS)
  post({ type: 'nessie:stack-change', id, ...change })
  return settle
}

/** Two frames: the first lets the swapped layer reach the compositor. */
export const announceNativeStackPainted = (detail: { id: number } | { key: string }): void => {
  const send = (): void => post({ type: 'nessie:stack-painted', ...detail })
  if (typeof requestAnimationFrame !== 'function') { send(); return }
  requestAnimationFrame(() => requestAnimationFrame(send))
}

/** Which layer the page stands on, and whether an edge swipe may leave it. */
export const publishNativeStackState = (state: { layerKey: string; swipeBack: boolean }): void => {
  post({ type: 'nessie:stack-state', ...state })
}

const subscribeShellInfo = (listener: () => void): (() => void) => {
  window.addEventListener(NATIVE_SHELL_INFO_EVENT, listener)
  return () => window.removeEventListener(NATIVE_SHELL_INFO_EVENT, listener)
}
const serverSnapshot = (): boolean => false

/** True while the installed shell presents this page's screens in its own stack. */
export const useNativeStack = (): boolean =>
  useSyncExternalStore(subscribeShellInfo, supportsNativeStack, serverSnapshot)

// Test-only: forget every change the page is still holding.
export const __resetNativeStack = (): void => {
  waiting.clear()
  nextChangeId = 0
}
