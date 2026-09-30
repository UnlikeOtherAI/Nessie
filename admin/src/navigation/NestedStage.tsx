import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { OverlayLayerProvider, useLayerCovered } from './overlay-layer'
import { useLocalBack } from './LocalBackContext'
import { ScreenBarLayerProvider } from './ScreenBarLayer'
import { useScreenBar } from './useScreenBar'

// A nested stage is how a state-driven screen joins the navigation stack: a
// column browser's next column, a Knowledge document or editor, a dashboard's
// add-widget panel. On a single-column layout the
// stack hosts it as a real layer — it slides in and out like a route, Back
// unwinds it, the edge swipe can drive it — and the page keeps rendering it
// through a portal, so context and state never leave the page. Where no
// stack hosts stages (a split layout, a test without a viewport) the stage
// renders inline, where it stands, and the page composes it.
//
// Keep a stage mounted and toggle `active`; an unmount leaves without
// motion. Rulebook: docs/navigation/overview.md §6.

export type NestedStageHost = {
  activate: (id: string, container: HTMLElement) => void
  deactivate: (id: string, options: { animate: boolean }) => void
  // Ids at or beneath the current position — changes with every commit, so
  // a stage whose entry was released under it (a sibling swap, a route
  // change) re-asserts itself instead of rendering into a container nothing
  // shows.
  stageIds: readonly string[]
  // A stage's layer key (`section:depth:key`), which the stage itself cannot
  // compute: the section and the depth it was pushed at belong to the stack.
  layerKeyOf: (id: string) => string | null
  // Every stage entry the stack still holds, including one sliding out
  // above the current position: its page keeps rendering it until the
  // stack releases the layer, so the Back slide never plays empty.
  retainedIds: readonly string[]
}

export const NestedStageHostContext = createContext<NestedStageHost | null>(null)

// Whether a stack hosts stages here. A page that must compose differently in
// the two cases asks the host, never a breakpoint: Knowledge keeps the space's
// root listing rendered beneath an open folder stage on a single-column
// layout, and composes one pane at a time where the stages render inline.
export const useNestedStageHosted = (): boolean =>
  useContext(NestedStageHostContext) !== null

export type NestedStageProps = {
  active: boolean
  children: ReactNode
  id: string
  // The Back control's label while this stage is on top.
  label: string
  onBack: () => void
  // Back precedence among simultaneously active stages: the deeper stage
  // registers the higher number.
  priority: number
  // Whether the edge swipe may close it. An editor mid-flush says false.
  swipeable?: boolean
  // What the native navigation bar says while this stage is on top, for a
  // stage that draws no header of its own (the dashboard panels, the executor
  // create panel). It is used only when nothing inside the stage has published
  // one, so a stage that does draw a header still wins (screen-bar.ts).
  title?: string
}

const StageBarFallback = ({ active, label, onBack, title }: {
  active: boolean; label: string; onBack: () => void; title?: string
}) => {
  useScreenBar({
    bar: { title: title ?? '', subtitle: null, leading: { kind: 'back', label }, items: [] },
    onBack, handlers: {},
  }, { active: active && title !== undefined, fallback: true })
  return null
}

const createContainer = (): HTMLElement | null => {
  if (typeof document === 'undefined') return null
  const container = document.createElement('div')
  container.className = 'phone-navigation-page'
  container.setAttribute('data-phone-navigation-page', '')
  return container
}

export const NestedStage = ({
  active,
  children,
  id,
  label,
  onBack,
  priority,
  swipeable,
  title,
}: NestedStageProps) => {
  const host = useContext(NestedStageHostContext)
  const [container] = useState(createContainer)
  // The stage's own layer, not the route layer its page renders in.
  const containerElement = useCallback(() => container, [container])
  const hosted = host !== null && container !== null

  // A route pushed over an open stage retains the stage, inert, beneath it:
  // Back then belongs to that route, not to the stage it covers.
  const covered = useLayerCovered(hosted ? containerElement : null)

  useLocalBack({
    active: active && hosted && !covered,
    id: `stage:${id}`,
    label,
    onBack,
    priority,
    swipeable,
  })

  // A retained page instance and a fresh one for the same route (a push
  // over an open stage mounts the page again) both render this stage under
  // one id; only the instance that pushed the entry may pop it, or the
  // second instance's unmount would close the first one's open stage.
  const owns = useRef(false)
  // Ownership decides whether this instance may publish the native bar for
  // the stage, and the children's own effects run before this layout effect —
  // so the first publish from a fresh instance is inert and needs a render to
  // follow. State, not a ref read, is what guarantees that render happens.
  const [owned, setOwned] = useState(false)
  useLayoutEffect(() => {
    if (!host || !container) return
    if (active) {
      if (!host.stageIds.includes(id)) {
        host.activate(id, container)
        owns.current = true
        setOwned(true)
      }
    } else if (owns.current && host.stageIds.includes(id)) {
      host.deactivate(id, { animate: true })
      owns.current = false
      setOwned(false)
    }
  }, [active, container, host, id])

  // The host value changes with every stack commit (its stageIds do), so the
  // unmount leave reads the latest host through a ref rather than
  // re-running — a cleanup on every commit would pop the stage it just
  // pushed.
  // The stage's bar of last resort, for a stage that draws no header. Set
  // only by the owning instance, and only while it is the stage on top, so a
  // retained instance beneath cannot overwrite it.
  const backRef = useRef(onBack)
  backRef.current = onBack
  // Handed to whatever renders inside: a pane owns its title and its actions
  // but not the way out of the stage it sits in.
  const stageBack = useMemo(
    () => ({ label, onBack: () => backRef.current() }),
    [label],
  )

  const hostRef = useRef(host)
  hostRef.current = host
  useLayoutEffect(() => () => {
    if (owns.current) hostRef.current?.deactivate(id, { animate: false })
  }, [id])

  if (hosted) {
    const shown = active || host.retainedIds.includes(id)
    // The children are portalled from this component's React position, so a
    // header inside the stage would otherwise read the *route* layer's key
    // from context and publish its bar over the page beneath it.
    return shown
      ? createPortal(
        <OverlayLayerProvider element={containerElement}>
          <ScreenBarLayerProvider
            back={stageBack}
            isStage
            layerKey={owned ? host.layerKeyOf(id) : null}
          >
            <StageBarFallback active={owned} label={label} onBack={stageBack.onBack} title={title} />
            {children}
          </ScreenBarLayerProvider>
        </OverlayLayerProvider>,
        container,
      )
      : null
  }
  return active ? <>{children}</> : null
}
