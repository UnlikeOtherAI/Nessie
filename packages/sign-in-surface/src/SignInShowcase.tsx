import { useEffect, useState, type ComponentType } from 'react'
import { CtoScene } from './story/cto-scene'
import type { SceneProps } from './story/engine'
import { GrantsScene } from './story/scenes-research'
import { GateBuildScene, GatePlanScene } from './story/scenes-gate'

export type ShowcaseSceneId = 'cto' | 'grants' | 'gate'

export type ShowcaseSlide = {
  id: ShowcaseSceneId
  title: string
  body: string
}

/**
 * Three of the homepage's replays of the product at work. The window inside
 * stays in English, like the homepage; each host translates the title and
 * the line under it. The people, organisation and figures are illustrative.
 */
export const SIGN_IN_SHOWCASE_SLIDES: ShowcaseSlide[] = [
  {
    body: 'Start a conversation, say what is broken and get on with your day. It reads the code, fixes it and pings you when the pull request is ready.',
    id: 'cto',
    title: 'Ask your CTO. Get a pull request.',
  },
  {
    body: 'It researches grants overnight, has the applications ready by morning for you to approve, and offers to look again every two weeks.',
    id: 'grants',
    title: 'Ask once. It keeps looking.',
  },
  {
    body: 'The researcher digs in, the PM writes the tickets into the Main Board, the CTO builds them and the tester checks them on a real Mac. You approve the plan and the release.',
    id: 'gate',
    title: 'From one sentence to a release.',
  },
]

// How long a finished scene holds before the next one starts.
const holdMs = 2600
// The pause between the gate project's plan and its build.
const gateBreakMs = 1400

/** The gate project in one slide: the plan, then the build that follows it. */
function GateScene({ layout, onFinish, playing }: SceneProps) {
  const [part, setPart] = useState<'plan' | 'planned' | 'build'>('plan')

  useEffect(() => {
    if (part !== 'planned') return undefined
    const timer = window.setTimeout(() => setPart('build'), gateBreakMs)
    return () => window.clearTimeout(timer)
  }, [part])

  return part === 'build'
    ? <GateBuildScene key="build" layout={layout} onFinish={onFinish} playing={playing} />
    : <GatePlanScene key="plan" layout={layout} onFinish={() => setPart('planned')} playing={playing} />
}

const scenes: Record<ShowcaseSceneId, ComponentType<SceneProps>> = {
  cto: CtoScene,
  gate: GateScene,
  grants: GrantsScene,
}

type SignInShowcaseProps = {
  slides?: ShowcaseSlide[]
  slidesLabel?: string
}

/**
 * The deep-water showcase band: one replay at a time in the Nessie window,
 * a title and a line under it. A slide moves on when its replay has finished
 * and held for a moment; the dots jump straight to one. Reduced motion shows
 * each replay finished and leaves the choice to the dots.
 */
export const SignInShowcase = ({
  slides = SIGN_IN_SHOWCASE_SLIDES,
  slidesLabel = 'Showcase slides',
}: SignInShowcaseProps) => {
  const [index, setIndex] = useState(0)
  const [finished, setFinished] = useState(false)
  const active = slides[index] ?? slides[0]

  useEffect(() => {
    if (!finished || slides.length < 2) return undefined
    const timer = window.setTimeout(() => {
      setFinished(false)
      setIndex((current) => (current + 1) % slides.length)
    }, holdMs)
    return () => window.clearTimeout(timer)
  }, [finished, slides.length])

  if (!active) return null
  const Scene = scenes[active.id]

  return (
    <div className="signin-showcase-panel">
      <div aria-hidden="true" className="signin-showcase-shade" />
      <div aria-hidden="true" className="signin-scene" key={`${active.id}-${index}`}>
        <Scene layout="wide" onFinish={() => setFinished(true)} playing />
      </div>
      <div className="signin-showcase-foot">
        <div aria-label={slidesLabel} className="signin-dots" role="tablist">
          {slides.map((slide, slideIndex) => (
            <button
              aria-label={slide.title}
              aria-selected={slideIndex === index}
              className="signin-dot"
              key={slide.id}
              onClick={() => {
                setFinished(false)
                setIndex(slideIndex)
              }}
              role="tab"
              type="button"
            />
          ))}
        </div>
        <div aria-live="polite">
          <h2 className="signin-showcase-title">{active.title}</h2>
          <p className="signin-showcase-body">{active.body}</p>
        </div>
      </div>
    </div>
  )
}
