import { useSyncExternalStore } from 'react'

import type { Agreement, IdentityCheck, SecurityProject } from '../../../../lib/deep-test-model'

/**
 * What the DeepTest preview remembers in this browser tab: how far the reader
 * got through the steps, and the example organisation's security projects.
 * Nothing here is sent anywhere, and none of it grants anything. The real
 * values belong to UnlikeOtherAI's sign-in service (the identity check and the
 * signed agreement) and to the API (the projects); this store goes when those
 * reads exist.
 *
 * It imports no example data on purpose: the Projects menu reads it on first
 * load to list the example projects.
 */
export type DeepTestPreviewState = {
  agreement: Agreement
  identity: IdentityCheck
  invitedUserIdsByProject?: Readonly<Record<string, readonly string[]>>
  projects: readonly SecurityProject[]
}

const KEY = 'nessie.admin.deeptest-preview.v1'
const FIRST_VISIT: DeepTestPreviewState = { agreement: { state: 'unsigned' }, identity: { state: 'none' }, projects: [] }
const IDENTITY_STATES: readonly string[] = ['none', 'checking', 'refused', 'verified']
const AGREEMENT_STATES: readonly string[] = ['unsigned', 'asked', 'signed']

const stateOf = (value: unknown): string | null => {
  if (typeof value !== 'object' || value === null || !('state' in value)) return null
  return typeof value.state === 'string' ? value.state : null
}

const isPreviewState = (value: unknown): value is DeepTestPreviewState => {
  if (typeof value !== 'object' || value === null) return false
  if (!('agreement' in value) || !('identity' in value) || !('projects' in value)) return false
  return AGREEMENT_STATES.includes(stateOf(value.agreement) ?? '')
    && IDENTITY_STATES.includes(stateOf(value.identity) ?? '')
    && Array.isArray(value.projects)
}

const stored = (): DeepTestPreviewState => {
  if (typeof window === 'undefined') return FIRST_VISIT
  try {
    const parsed: unknown = JSON.parse(window.sessionStorage.getItem(KEY) ?? 'null')
    return isPreviewState(parsed) ? parsed : FIRST_VISIT
  } catch {
    return FIRST_VISIT
  }
}

let current: DeepTestPreviewState | null = null
const listeners = new Set<() => void>()

const snapshot = (): DeepTestPreviewState => (current ??= stored())
const firstVisit = (): DeepTestPreviewState => FIRST_VISIT
const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export const useDeepTestPreviewState = (): DeepTestPreviewState =>
  useSyncExternalStore(subscribe, snapshot, firstVisit)

export const updateDeepTestPreview = (change: (state: DeepTestPreviewState) => DeepTestPreviewState): void => {
  const next = change(snapshot())
  current = next
  try {
    // A check that was under way when the tab closed is over: it reads as not started, never as waiting for ever.
    const kept: DeepTestPreviewState = next.identity.state === 'checking' ? { ...next, identity: { state: 'none' } } : next
    window.sessionStorage.setItem(KEY, JSON.stringify(kept))
  } catch {
    // A browser that refuses storage keeps the preview for this page only.
  }
  for (const listener of listeners) listener()
}
