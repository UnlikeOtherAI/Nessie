import { SHELL_LAYER_KEY, type ScreenBar, type ScreenBarMessage } from '@nessie/screen-bar'
import type { NativeScreenBarTransition } from './native-shell-layout'

/** Descriptors stay keyed while the stack animates between two layers. */
export type NativeScreenBarState = {
  contentGeneration: string | null
  retiredDocuments: readonly string[]
  bars: Readonly<Record<string, ScreenBar>>
  currentLayerKey: string | null
  transition: NativeScreenBarTransition | null
}

export const DEFAULT_NATIVE_SCREEN_BAR_STATE: NativeScreenBarState = {
  contentGeneration: null, retiredDocuments: [], bars: {}, currentLayerKey: null, transition: null,
}

export type NativeScreenBarAction =
  | { message: ScreenBarMessage; kind: 'bar' }
  | { kind: 'transition'; transition: NativeScreenBarTransition }
  | { kind: 'transition-end' }
  | { kind: 'document-start' }

const MAX_REMEMBERED_LAYERS = 16

export const reduceNativeScreenBar = (
  state: NativeScreenBarState,
  action: NativeScreenBarAction,
): NativeScreenBarState => {
  if (action.kind === 'document-start') return {
    ...DEFAULT_NATIVE_SCREEN_BAR_STATE,
    retiredDocuments: state.contentGeneration
      ? [...state.retiredDocuments, contentGenerationDocument(state.contentGeneration)] : state.retiredDocuments,
  }
  if (action.kind === 'transition-end') return { ...state, transition: null }
  const incoming = action.kind === 'bar' ? action.message.contentGeneration : action.transition.contentGeneration
  if (state.retiredDocuments.includes(contentGenerationDocument(incoming))) return state
  if (incoming !== state.contentGeneration) {
    if (!isNewerContentGeneration(state.contentGeneration, incoming)) return state
    state = { ...DEFAULT_NATIVE_SCREEN_BAR_STATE,
      contentGeneration: incoming, retiredDocuments: state.retiredDocuments }
  }
  if (action.kind === 'transition') {
    return { ...state, currentLayerKey: action.transition.to, transition: action.transition }
  }
  const { layerKey, bar } = action.message
  if (layerKey === null) return { ...state, currentLayerKey: null, transition: null }
  const bars = { ...state.bars }
  if (bar === null) delete bars[layerKey]
  else bars[layerKey] = bar
  const protectedKeys = new Set([
    SHELL_LAYER_KEY, layerKey, state.currentLayerKey, state.transition?.from, state.transition?.to,
  ])
  for (const candidate of Object.keys(bars)) {
    if (Object.keys(bars).length <= MAX_REMEMBERED_LAYERS) break
    if (!protectedKeys.has(candidate)) delete bars[candidate]
  }
  // Publishing or retiring shell chrome must never take over a screen or its motion.
  if (layerKey === SHELL_LAYER_KEY) return { ...state, bars }
  // Updates to a retained outgoing layer fill its lane without reversing the transition.
  return { ...state, bars, currentLayerKey: state.transition ? state.currentLayerKey : layerKey }
}

export const nativeScreenBarFor = (state: NativeScreenBarState, layerKey: string | null): ScreenBar | null =>
  layerKey === null ? null : state.bars[layerKey] ?? null

export const currentNativeScreenBar = (state: NativeScreenBarState): ScreenBar | null =>
  nativeScreenBarFor(state, state.currentLayerKey)

export const nativeScreenBarTransitionLanes = (state: NativeScreenBarState): {
  incoming: ScreenBar | null
  outgoing: ScreenBar | null
} | null => state.transition ? {
  incoming: nativeScreenBarFor(state, state.transition.to),
  outgoing: nativeScreenBarFor(state, state.transition.from),
} : null

/** A document may advance its epoch; only document-start admits a new document. */
export const isNewerContentGeneration = (current: string | null, incoming: string): boolean => {
  const split = (value: string) => /^(.*):([0-9]+)$/.exec(value)
  const next = split(incoming)
  if (!next || !next[1] || !Number.isSafeInteger(Number(next[2]))) return false
  if (current === null) return true
  const previous = split(current)
  return Boolean(previous && previous[1] === next[1] && Number(next[2]) > Number(previous[2]))
}

export const contentGenerationDocument = (generation: string): string => generation.slice(0, generation.lastIndexOf(':'))
