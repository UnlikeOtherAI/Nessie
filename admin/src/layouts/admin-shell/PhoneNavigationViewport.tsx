import { useOpenRoute } from '../../navigation/useOpenRoute'
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { UNSAFE_LocationContext, useLocation } from 'react-router-dom'
import {
  getPhoneNavigationDirection,
  type PhoneNavigationDirection,
} from '../../navigation/phone-navigation'
import {
  advancePhoneNavigationStack,
  committedPhoneNavigationRoute,
  createPhoneNavigationStack,
  currentPhoneNavigationEntry,
  dropPhoneNavigationEntriesAboveCurrent,
  hasPhoneNavigationStage,
  isPhoneNavigationStageEntry,
  STAGE_KEY_PREFIX,
  popPhoneNavigationStage,
  pushPhoneNavigationStage,
  refreshPhoneNavigationRoute,
  type PhoneNavigationStack,
} from './phone-navigation-stack'
import { NAV_MOTION, runStackTransition, type StackTransitionRun } from '../../navigation/motion'
import { publishCurrentLayerKey, publishScreenTransition } from '../../navigation/screen-bar'
import {
  publishNativeStackState, requestNativeStackChange, useNativeSplitStack, useNativeStack,
} from '../../navigation/native-stack'
import { useStackTransitionGuard } from '../../navigation/useStackSettled'
import { useReducedMotion } from '../../navigation/reduced-motion'
import type { NavigationLayout } from '../../navigation/layout'
import { NestedStageHostContext, type NestedStageHost } from '../../navigation/NestedStage'
import { haptic } from '../../lib/haptics'
import { announceScreen, blurBeforePush, layerHoldsFocus, settleFocus } from '../../navigation/settle'
import { resolveBack } from '../../navigation/back'
import { readMenuReturnTo } from '../../navigation/menu-return'
import { usePhoneBackSwipeGesture } from './usePhoneBackSwipe'
import { useLocalBackSnapshot } from '../../navigation/LocalBackContext'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'
import {
  PhoneNavigationLayer,
  type LayerPayload,
  type LayerRole,
} from './PhoneNavigationLayer'

type PhoneNavigationViewportProps = {
  children: ReactNode
  // A native screen covers this stack (an installed shell's own conversation
  // over a web page): the stack keeps the screen it was on, live and
  // untouched, so the shell can return to it without a reload or a redraw.
  // The route and children handed in while frozen are ignored.
  frozen?: boolean
  // `single` is the one stack over the whole content region; `split` is
  // the stack inside a pinned list column's detail area, where the root is
  // the column itself, in-parent nested rows swap in place, and no edge
  // swipe arms (the column has no edge of its own; docs/navigation/overview.md §5).
  layout?: NavigationLayout
  pathname: string
  // Renders a screen the stack seeds beneath a cold start's landing route
  // (docs/navigation/overview.md §8): the shell supplies the section's list for a
  // root and the route table's page for anything else.
  seed?: (pathname: string) => ReactNode
}

type Stack = PhoneNavigationStack<LayerPayload>

type ActiveTransition = {
  direction: PhoneNavigationDirection
  fromLayerKey: string
  id: number
  // Whether the leaving screen held focus when the transition began; the
  // settle reads it to decide where focus lands (docs/navigation/overview.md §12).
  outgoingHadFocus: boolean
  // `held`: an installed shell with its own navigation stack runs the motion.
  // The outgoing layer stays on screen until the shell commits the change
  // (navigation/native-stack.ts); nothing here animates.
  phase: 'held' | 'preparing' | 'running'
  toLayerKey: string
}

// Closes the lane if the animation's finish never arrives (a discarded
// animation, a hidden tab): the scripted duration plus slack.
const TRANSITION_FALLBACK_SLACK_MS = 100
// Advances out of `preparing` if the two pre-paint frames never arrive
// (a throttled or backgrounded tab whose rAF callbacks are suspended).
const PREPARING_FALLBACK_MS = 150

const isDocumentHidden = (): boolean =>
  typeof document !== 'undefined' && document.visibilityState === 'hidden'

// The navigation stack. Route screens and nested stages are one retained DOM
// stack: lower layers stay mounted and inert under the current one,
// preserving scroll and component state. A forward push covers the
// immediate predecessor; Back slides the outgoing layer away from the
// retained target; the edge swipe drives the same two layers with the
// finger. One instance covers a phone's whole content region; on a split
// layout one sits in each detail column (docs/navigation/overview.md §4–§6).
export const PhoneNavigationViewport = ({
  children,
  frozen = false,
  layout = 'single',
  pathname,
  seed,
}: PhoneNavigationViewportProps) => {
  // One bar and one motion on the installed shell's stack: a phone's whole
  // screen, or the detail column beside a list drawn by the installed shell.
  // Any other `split` keeps the web's.
  const splitStack = useNativeSplitStack()
  const nativeStack = useNativeStack() && (layout === 'single' || splitStack)
  const navigate = useOpenRoute()
  const { key: locationKey, state: locationState } = useLocation()
  const menuReturnTo = readMenuReturnTo(pathname, locationState)
  const navigation = usePhoneNavigation()
  // Subscribing here re-arms the gesture when an owner registers or leaves.
  useLocalBackSnapshot()
  const reducedMotion = useReducedMotion()
  const locationContext = useContext(UNSAFE_LocationContext)
  const viewportRef = useRef<HTMLDivElement>(null)

  const seedRef = useRef(seed)
  seedRef.current = seed
  const seedPayload = useCallback((seededPathname: string): LayerPayload => ({
    kind: 'seeded',
    pathname: seededPathname,
    screen: seedRef.current?.(seededPathname) ?? null,
  }), [])
  const seedEntries = seed ? seedPayload : undefined

  const initialStack = useRef<Stack | null>(null)
  if (initialStack.current === null) {
    initialStack.current = createPhoneNavigationStack(pathname, {
      kind: 'screen',
      locationContext,
      screen: children,
    }, layout, seedEntries, undefined, menuReturnTo ?? undefined)
  }
  const [stack, setStack] = useState<Stack>(initialStack.current)
  const stackRef = useRef(stack)
  const [transition, setTransition] = useState<ActiveTransition | null>(null)
  useStackTransitionGuard(transition !== null)
  const transitionRef = useRef<ActiveTransition | null>(null)
  const transitionId = useRef(0)
  // A committed interactive swipe has already animated one exact target into
  // place. Remember that pathname (rather than a loose boolean) so an
  // unrelated navigation that wins the same event turn can never have its
  // own transition suppressed. Stages get the same marker by id.
  const suppressNextRouteAnimation = useRef<string | null>(null)
  const suppressNextStageAnimation = useRef<string | null>(null)
  const wasFrozenRef = useRef(frozen)

  const commitStack = useCallback((next: Stack): void => {
    stackRef.current = next
    setStack(next)
  }, [])

  const commitTransition = useCallback((next: ActiveTransition | null): void => {
    transitionRef.current = next
    setTransition(next)
  }, [])

  const finishTransition = useCallback((id: number): void => {
    const finished = transitionRef.current
    if (finished?.id !== id) return
    commitStack(dropPhoneNavigationEntriesAboveCurrent(stackRef.current))
    commitTransition(null)
    // The settle: focus and announce the screen that has landed, never
    // mid-slide. The DOM still carries the transition's layer names here,
    // and the landing layer is "incoming" for a push and a pop alike.
    const top = viewportRef.current?.querySelector('[data-phone-navigation-layer="incoming"]') ?? null
    settleFocus({ direction: finished.direction, top, outgoingHadFocus: finished.outgoingHadFocus })
    announceScreen(top)
  }, [commitStack, commitTransition])

  const startTransition = useCallback((
    direction: PhoneNavigationDirection,
    fromLayerKey: string,
    toLayerKey: string,
  ): void => {
    const active = typeof document === 'undefined' ? null : document.activeElement
    // The DOM still shows the pre-transition pose: the screen that is about
    // to leave (a pop) or be covered (a push) is the current layer.
    const outgoing = viewportRef.current?.querySelector('[data-phone-navigation-layer="current"]') ?? null
    const outgoingHadFocus = layerHoldsFocus(outgoing, active)
    // A push closes the soft keyboard on purpose, not as a side effect of
    // the outgoing layer becoming inert.
    if (direction === 'forward') blurBeforePush(active)
    if (nativeStack) {
      transitionId.current += 1
      commitTransition({
        direction, fromLayerKey, id: transitionId.current, outgoingHadFocus, phase: 'held', toLayerKey,
      })
      return
    }
    const hidden = isDocumentHidden()
    // Announced as the transition starts, from this layout effect — ahead of
    // the bridge's passive effect, and well ahead of the incoming layer
    // mounting and publishing its own descriptor. Only `single` announces: a
    // split layout's detail column is not the phone's one bar.
    if (layout === 'single') {
      publishScreenTransition({
        direction,
        durationMs: reducedMotion || hidden ? 0 : NAV_MOTION.durationMs,
        from: fromLayerKey,
        to: toLayerKey,
      })
    }
    transitionId.current += 1
    commitTransition({
      direction,
      fromLayerKey,
      id: transitionId.current,
      outgoingHadFocus,
      // Back already has two painted, retained screens. A forward push has
      // just mounted its destination, so hold it offscreen until the browser
      // has painted that DOM once before starting either transform. A hidden
      // document never paints or runs rAF, so skip preparing and commit at once.
      phase: direction === 'forward' && !reducedMotion && !hidden ? 'preparing' : 'running',
      toLayerKey,
    })
  }, [commitTransition, layout, nativeStack, reducedMotion])

  // The shell's commit is the whole transition on a native stack: the layers
  // swap in one frame, under the shell's picture of the outgoing screen.
  const heldId = transition?.phase === 'held' ? transition.id : null
  useLayoutEffect(() => {
    const held = transitionRef.current
    if (heldId === null || !held || held.id !== heldId) return undefined
    return requestNativeStackChange(
      { direction: held.direction, from: held.fromLayerKey, to: held.toLayerKey },
      () => finishTransition(heldId),
    )
  }, [finishTransition, heldId])

  // Route children are captured only after the route commits. Until this
  // layout effect, React continues to render the previous stack unchanged;
  // a retained lower layer can therefore never receive the incoming route's
  // children for a frame.
  useLayoutEffect(() => {
    const wasFrozen = wasFrozenRef.current
    wasFrozenRef.current = frozen
    if (frozen) return
    const current = stackRef.current
    const committed = committedPhoneNavigationRoute(current)
    const payload: LayerPayload = { kind: 'screen', locationContext, screen: children }
    if (committed.pathname === pathname) {
      commitStack(menuReturnTo
        ? advancePhoneNavigationStack(current, pathname, payload, layout, seedEntries, menuReturnTo)
        : refreshPhoneNavigationRoute(current, payload))
      return
    }

    // A navigation arriving mid-slide settles the running transition first
    // (its end pose commits, its released entries drop, its settle runs), so
    // the new one starts from a clean stack instead of preempting a half-
    // finished pose (docs/navigation/overview.md §13).
    const running = transitionRef.current
    if (running) finishTransition(running.id)
    const base = stackRef.current
    const direction = getPhoneNavigationDirection(committed.pathname, pathname, layout)
    let next = advancePhoneNavigationStack(base, pathname, payload, layout, seedEntries, menuReturnTo ?? undefined)
    // Unfreezing onto a different web route means a native screen covered this
    // viewport in between, so comparing the buried web layer would emit a stale
    // transition (or a bogus Back pop) against a screen no longer on top.
    const suppressed = wasFrozen || suppressNextRouteAnimation.current === pathname
    suppressNextRouteAnimation.current = null

    if (!direction || suppressed) {
      // Nothing will animate, so nothing above the new current entry will
      // ever be shown again: an interactive swipe already animated its Back,
      // and an in-place swap has no outgoing screen.
      next = dropPhoneNavigationEntriesAboveCurrent(next)
      commitTransition(null)
      commitStack(next)
      return
    }

    const fromLayerKey = currentPhoneNavigationEntry(base).layerKey
    const toLayerKey = currentPhoneNavigationEntry(next).layerKey
    const hasBothLayers = next.entries.some((entry) => entry.layerKey === fromLayerKey)
      && next.entries.some((entry) => entry.layerKey === toLayerKey)
    commitStack(next)
    if (!hasBothLayers) {
      commitTransition(null)
      return
    }
    startTransition(direction, fromLayerKey, toLayerKey)
  }, [
    children,
    commitStack,
    commitTransition,
    finishTransition,
    frozen,
    layout,
    locationContext,
    menuReturnTo,
    pathname,
    seedEntries,
    startTransition,
  ])

  // Nested stages join the same stack (docs/navigation/overview.md §6): activation
  // pushes a layer over the current entry and runs the forward motion;
  // deactivation makes the entry beneath current and runs Back, unless the
  // edge swipe already animated it. Only a single-column layout hosts
  // stages; a split layout's pages compose their stages inline.
  const activateStage = useCallback((id: string, container: HTMLElement): void => {
    const running = transitionRef.current
    if (running) finishTransition(running.id)
    const current = stackRef.current
    const next = pushPhoneNavigationStage(current, id, { kind: 'stage', container })
    if (next === current) return
    const fromLayerKey = currentPhoneNavigationEntry(current).layerKey
    commitStack(next)
    startTransition('forward', fromLayerKey, currentPhoneNavigationEntry(next).layerKey)
  }, [commitStack, finishTransition, startTransition])

  const deactivateStage = useCallback((id: string, options: { animate: boolean }): void => {
    if (!hasPhoneNavigationStage(stackRef.current, id)) return
    const running = transitionRef.current
    if (running) finishTransition(running.id)
    const current = stackRef.current
    const suppressed = suppressNextStageAnimation.current === id
    suppressNextStageAnimation.current = null
    const outgoing = currentPhoneNavigationEntry(current)
    const next = popPhoneNavigationStage(current, id)
    if (next === current) return
    const isTop = outgoing.key === `stage:${id}`
    if (!options.animate || suppressed || !isTop) {
      commitTransition(null)
      commitStack(dropPhoneNavigationEntriesAboveCurrent(next))
      return
    }
    commitStack(next)
    startTransition('back', outgoing.layerKey, currentPhoneNavigationEntry(next).layerKey)
  }, [commitStack, commitTransition, finishTransition, startTransition])

  // Every live stage entry's layer key, by stage id.
  const stageLayerKeys = useMemo(() => {
    const keys = new Map<string, string>()
    for (const entry of stack.entries) {
      if (isPhoneNavigationStageEntry(entry)) {
        keys.set(entry.key.slice(STAGE_KEY_PREFIX.length), entry.layerKey)
      }
    }
    return keys
  }, [stack])

  const stageIds = useMemo(
    () => stack.entries
      .filter((entry, index) => index <= stack.currentIndex && isPhoneNavigationStageEntry(entry))
      .map((entry) => entry.key.slice('stage:'.length)),
    [stack],
  )
  const retainedIds = useMemo(
    () => stack.entries
      .filter((entry) => isPhoneNavigationStageEntry(entry))
      .map((entry) => entry.key.slice('stage:'.length)),
    [stack],
  )
  const stageHost = useMemo<NestedStageHost | null>(
    () => (layout === 'single'
      ? {
        activate: activateStage,
        deactivate: deactivateStage,
        // A stage's layer key embeds the section and depth it was pushed at,
        // which the stage component cannot know for itself.
        layerKeyOf: (id: string) => stageLayerKeys.get(id) ?? null,
        retainedIds,
        stageIds,
      }
      : null),
    [activateStage, deactivateStage, layout, retainedIds, stageIds, stageLayerKeys],
  )

  useEffect(() => {
    if (
      !transition
      || transition.direction !== 'forward'
      || transition.phase !== 'preparing'
    ) return undefined

    const id = transition.id
    if (isDocumentHidden()) {
      finishTransition(id)
      return undefined
    }

    const advanceToRunning = () => {
      if (transitionRef.current?.id !== id) return
      commitTransition({ ...transition, phase: 'running' })
    }

    const onVisibilityChange = () => {
      if (isDocumentHidden()) finishTransition(id)
    }
    document.addEventListener('visibilitychange', onVisibilityChange)

    // rAF callbacks run before paint. The first boundary lets the prepared
    // offscreen layer reach the compositor; changing classes in the second
    // starts motion only after that prepared state has actually been painted.
    let secondFrame = 0
    const firstFrame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(advanceToRunning)
    })
    const timer = window.setTimeout(advanceToRunning, PREPARING_FALLBACK_MS)

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.clearTimeout(timer)
      cancelAnimationFrame(firstFrame)
      if (secondFrame !== 0) cancelAnimationFrame(secondFrame)
    }
  }, [commitTransition, finishTransition, transition])

  // The running phase is the one scripted motion: both layers animate on the
  // Web Animations API from their static poses to the end poses that the
  // finishing classes then hold. Cleanup runs when the transition state
  // changes — in React's commit, before paint — so the static end pose is
  // already painted when the animation's fill is released, and nothing jumps.
  useLayoutEffect(() => {
    if (!transition || transition.phase !== 'running') return undefined
    const viewport = viewportRef.current
    const layer = (name: string): Element | null =>
      viewport?.querySelector(`[data-phone-navigation-layer="${name}"]`) ?? null
    const forward = transition.direction === 'forward'
    // A hidden document paints nothing: the slide commits at once, so a
    // tab that comes back is already settled rather than mid-animation.
    const hidden = document.visibilityState === 'hidden'
    const run: StackTransitionRun = runStackTransition({
      top: layer(forward ? 'incoming' : 'outgoing'),
      bottom: layer(forward ? 'outgoing' : 'incoming'),
      direction: transition.direction,
      reducedMotion: reducedMotion || hidden,
    })
    const id = transition.id
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') finishTransition(id)
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    let closed = false
    void run.finished.then(() => {
      if (!closed) finishTransition(id)
    })
    const timer = window.setTimeout(
      () => finishTransition(id),
      run.durationMs + TRANSITION_FALLBACK_SLACK_MS,
    )
    return () => {
      closed = true
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.clearTimeout(timer)
      run.cancel()
    }
  }, [finishTransition, reducedMotion, transition])

  // The finger settles first; only its completion changes the route or
  // closes the stage. The swipe drives the retained layers, so it arms when
  // the one resolver answers with a route Back, or with an owner that is the
  // stage on top of this stack and allows the gesture.
  const backAction = navigation?.resolveBackAction(pathname) ?? null
  const topEntry = currentPhoneNavigationEntry(stack)

  // Which layer the native bar should be reading. The bridge cannot derive
  // this: `nessie:screen` carries a pathname, and a pathname cannot name a
  // layer — a stage does not change it, and a channel and its info route
  // share a classifier key. Only `single` publishes, and the detail column an
  // iPad shell draws a bar for: any other split layout's detail column is not
  // the phone's one bar (screen-bar.ts).
  useEffect(() => {
    if (layout !== 'single' && !nativeStack) return undefined
    publishCurrentLayerKey(topEntry.layerKey)
    return () => publishCurrentLayerKey(null)
  }, [layout, nativeStack, topEntry.layerKey])
  const gestureArmed = backAction?.kind === 'route'
    || (backAction?.kind === 'owner' && backAction.swipeable && topEntry.key === backAction.id)

  // The shell's own edge swipe pops this layer, so it must know before the
  // finger lands whether Back here is a plain return or something that can
  // refuse (an editor mid-save, an open dialog).
  const swipeBack = !frozen && stack.currentIndex > 0 && transition === null && gestureArmed
  // Every history entry reports, even one that reuses its layer: the shell reads which
  // screen a route belongs to from the report that follows it.
  useEffect(() => {
    if (nativeStack && !frozen) publishNativeStackState({ layerKey: topEntry.layerKey, swipeBack })
  }, [frozen, locationKey, nativeStack, swipeBack, topEntry.layerKey])

  const performGestureBack = useCallback(() => {
    const activeTransition = transitionRef.current
    if (activeTransition) finishTransition(activeTransition.id)
    if (!navigation) {
      // Outside the controller (isolated tests) fall back to the parent.
      const action = resolveBack({ pathname, owners: null, ledger: null })
      if (action?.kind !== 'route') return
      suppressNextRouteAnimation.current = action.to
      void navigate(action.to)
      return
    }
    // Resolve while the gesture is still armed, then execute that immutable
    // action. Re-resolving through performBack after the settle could let a
    // newly mounted owner consume the swipe and leave the suppression marker
    // attached to the wrong future navigation.
    const action = backAction
    if (!action) return
    if (action.kind === 'owner') {
      suppressNextStageAnimation.current = action.id.slice('stage:'.length)
    } else {
      suppressNextRouteAnimation.current = action.to
    }
    // The one haptic of a Back: the swipe has settled and the route is about
    // to change. A cancelled swipe and a tapped Back give none.
    haptic('light')
    navigation.performBackAction(action)
  }, [backAction, finishTransition, navigate, navigation, pathname])

  usePhoneBackSwipeGesture({
    layerKey: topEntry.layerKey,
    locationKey,
    enabled: layout === 'single' && !nativeStack && stack.currentIndex > 0 && transition === null && gestureArmed,
    onCommit: performGestureBack,
    // The gesture's own settle, which `startTransition` never sees: the
    // viewport suppresses the route animation because this already ran it.
    // A cancel settles back to the layer it started from.
    onSettleStart: (outcome, durationMs) => {
      if (layout !== 'single' || outcome === 'cancel') return
      const top = stack.entries[stack.currentIndex]
      const beneath = stack.entries[stack.currentIndex - 1]
      if (!top || !beneath) return
      publishScreenTransition({
        direction: 'back',
        durationMs,
        from: top.layerKey,
        to: beneath.layerKey,
      })
    },
    reducedMotion,
    viewportRef,
  })

  const roleOf = (index: number): LayerRole => {
    const entry = stack.entries[index]!
    if (transition) {
      const forward = transition.direction === 'forward'
      if (entry.layerKey === (forward ? transition.toLayerKey : transition.fromLayerKey)) return 'top'
      if (entry.layerKey === (forward ? transition.fromLayerKey : transition.toLayerKey)) return 'bottom'
      return 'hidden'
    }
    if (index === stack.currentIndex) return 'top'
    if (index === stack.currentIndex - 1) return 'bottom'
    return 'hidden'
  }

  return (
    <NestedStageHostContext.Provider value={stageHost}>
      <div
        className="phone-navigation-viewport"
        data-phone-navigation-direction={transition?.direction}
        data-phone-navigation-gesture="idle"
        data-phone-navigation-layout={layout}
        data-phone-navigation-phase={transition?.phase}
        data-phone-navigation-viewport
        ref={viewportRef}
      >
        {stack.entries.map((entry, index) => (
          <PhoneNavigationLayer
            entry={entry}
            frozen={frozen}
            key={entry.layerKey}
            role={roleOf(index)}
            transition={transition}
          />
        ))}
      </div>
    </NestedStageHostContext.Provider>
  )
}
