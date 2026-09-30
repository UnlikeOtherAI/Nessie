// What the native navigation bar shows, as one published fact per layer.
//
// The sibling of `screen.ts`, and deliberately keyed differently. A title is a
// per-pathname fact, so `screen.ts` keys by pathname and that is right for
// `document.title`. A *bar* is a per-layer fact, and the two differ in exactly
// the cases the bar has to get right:
//
//   - A nested stage never changes the pathname. An open Knowledge editor
//     still reports the space's own route, so anything keyed by pathname — or
//     derived from the registry's `screenType` — says "root" while the reader
//     is in an editor.
//   - Two screens can share one layer. `/channels/:id/info` renders the
//     channel's header *and* a full-screen overlay over it; so does a reply
//     thread. Keyed by pathname, last writer wins and the bar shows the
//     channel's title over the info screen.
//
// So: keyed by the stack's `layerKey` (`section:depth:key`), never the
// classifier's bare route `key` — a channel and its info route share that one
// while both are alive in the stack. And within a layer the publishers form a
// stack rather than a slot, so an overlay sits over its page's header and
// hands the bar back when it closes.
//
// Rulebook: docs/navigation/native-shell.md and @nessie/screen-bar.

import { useSyncExternalStore } from 'react'
import type { ScreenBar, ScreenBarItem } from '@nessie/screen-bar'
export type { ScreenBar, ScreenBarItem } from '@nessie/screen-bar'

export type ScreenBarHandlers = Record<string, (itemId?: string) => void>
export type PublishedBar = {
  bar: ScreenBar
  onBack: (() => void) | null
  handlers: ScreenBarHandlers
}

type Entry = PublishedBar & { handle: string }
const layers = new Map<string, Entry[]>()
const fallbacks = new Map<string, PublishedBar>()
const listeners = new Set<() => void>()
let revision = 0
let currentLayerKey: string | null = null
const notify = (): void => {
  revision += 1
  for (const listener of listeners) listener()
}

// Compare only data. Closure identity changes on every render, and the live
// entry still takes those closures even when the visible bar did not change.
const sameData = (left: unknown, right: unknown): boolean => {
  if (left === right) return true
  if (typeof left !== 'object' || left === null || typeof right !== 'object' || right === null) return false
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((value, index) => sameData(value, right[index]))
  }
  const a = left as Record<string, unknown>
  const b = right as Record<string, unknown>
  return Object.keys(a).length === Object.keys(b).length
    && Object.keys(a).every((key) => Object.hasOwn(b, key) && sameData(a[key], b[key]))
}
export const sameScreenBar = (left: ScreenBar | null, right: ScreenBar | null): boolean => sameData(left, right)

/** Mount order is precedence; updates replace an entry without moving it. */
export const publishScreenBar = (layerKey: string, handle: string, published: PublishedBar): void => {
  const entries = layers.get(layerKey) ?? []
  const index = entries.findIndex((entry) => entry.handle === handle)
  const previous = index === -1 ? null : entries[index]?.bar ?? null
  const entry = { ...published, handle }
  if (index === -1) entries.push(entry)
  else entries[index] = entry
  layers.set(layerKey, entries)
  if (index === -1 || !sameScreenBar(previous, published.bar)) notify()
}

/** Called on unmount or deactivation, never merely because a bar changed. */
export const unpublishScreenBar = (layerKey: string, handle: string): void => {
  const entries = layers.get(layerKey)
  if (!entries) return
  const next = entries.filter((entry) => entry.handle !== handle)
  if (next.length === entries.length) return
  if (next.length === 0) layers.delete(layerKey)
  else layers.set(layerKey, next)
  notify()
}

/** The top publisher, with its data and live handlers, or the stage fallback. */
export const screenBarFor = (layerKey: string | null): PublishedBar | null => {
  if (!layerKey) return null
  return layers.get(layerKey)?.at(-1) ?? fallbacks.get(layerKey) ?? null
}

/** Stable across a publisher's renders, different when an overlay takes its place. */
export const screenBarOwnerFor = (layerKey: string): string | null => layers.get(layerKey)?.at(-1)?.handle ?? null

// Stage effects run after their children's, so fallback must never join the
// publisher stack and cover a child's actual header.
export const setLayerFallback = (layerKey: string, published: PublishedBar | null): void => {
  const previous = fallbacks.get(layerKey)?.bar ?? null
  if (published === null) fallbacks.delete(layerKey)
  else fallbacks.set(layerKey, published)
  if (!sameScreenBar(previous, published?.bar ?? null)) notify()
}

const warnStaleTap = (layerKey: string, id: string): void => {
  if (import.meta.env?.DEV) console.warn(`Screen bar ignored stale tap: ${layerKey} / ${id}`)
}

/** Resolve against the named layer's live data, including during a transition. */
export const performScreenBarAction = (layerKey: string, id: string, itemId?: string): void => {
  const published = screenBarFor(layerKey)
  // Team is the leading lane; the anchor's left coordinate is the itemId.
  if (id === 'team' && published?.bar.leading?.kind === 'team') {
    published.handlers.team?.(itemId)
    return
  }
  const item = published?.bar.items.find((candidate) => candidate.id === id)
  if (!published || !item || item.disabled) { warnStaleTap(layerKey, id); return }
  if (item.kind === 'menu') {
    const entry = item.entries.find((candidate) => candidate.id === itemId)
    if (!entry || entry.kind !== 'item' || entry.disabled) { warnStaleTap(layerKey, id); return }
  }
  if (!Object.hasOwn(published.handlers, id)) { warnStaleTap(layerKey, id); return }
  published.handlers[id]?.(itemId)
}

export const performScreenBarBack = (layerKey: string): void => {
  const published = screenBarFor(layerKey)
  if (published?.bar.leading?.kind !== 'back' || !published.onBack) {
    warnStaleTap(layerKey, 'back')
    return
  }
  published.onBack()
}

export const publishCurrentLayerKey = (layerKey: string | null): void => {
  if (currentLayerKey === layerKey) return
  currentLayerKey = layerKey
  notify()
}
export const currentScreenLayerKey = (): string | null => currentLayerKey
export const subscribeScreenBars = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
const snapshot = (): number => revision
export const useCurrentScreenBar = (): { bar: ScreenBar | null, layerKey: string | null } => {
  useSyncExternalStore(subscribeScreenBars, snapshot, snapshot)
  return { bar: screenBarFor(currentLayerKey)?.bar ?? null, layerKey: currentLayerKey }
}
export const resetScreenBars = (): void => {
  fallbacks.clear()
  layers.clear()
  currentLayerKey = null
  notify()
}

/**
 * A stack transition, for the native bar to run alongside the layers.
 *
 * The bar cannot animate off `nessie:screen-bar` alone: that says what the
 * current layer is, not that it is *moving*, and on a forward push it arrives
 * before the incoming layer has even mounted. So the viewport announces the
 * transition as it starts it — from the layout effect, ahead of the bridge's
 * passive effect — and the native side animates between two descriptors it
 * already holds.
 *
 * `from` and `to` are layer keys. The incoming layer's descriptor may not
 * exist yet when this fires (its header publishes a render later); the native
 * reducer fills that lane late rather than restarting the animation.
 */
export type ScreenTransition = {
  direction: 'back' | 'forward'
  durationMs: number
  from: string
  to: string
}

const transitionListeners = new Set<(transition: ScreenTransition) => void>()

export const onScreenTransition = (
  listener: (transition: ScreenTransition) => void,
): (() => void) => {
  transitionListeners.add(listener)
  return () => { transitionListeners.delete(listener) }
}

export const publishScreenTransition = (transition: ScreenTransition): void => {
  for (const listener of transitionListeners) listener(transition)
}

export type PublishedShellItems = { items: ScreenBarItem[]; handlers: ScreenBarHandlers }
