import { faAndroid } from '@fortawesome/free-brands-svg-icons'
import { faCheck } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react'
import { androidDownloadUrl, contactUrl } from './content'
import {
  ComplianceScene,
  CtoScene,
  GateBuildScene,
  GatePlanScene,
  GrantsScene,
  SalesScene,
  complianceBeats,
  gateBuildBeats,
  gatePlanBeats,
  grantsBeats,
  salesBeats,
  story,
  type Beat,
  type SceneProps,
  type StoryId,
} from '@nessie/sign-in-surface'
import { useCopy } from '../i18n/catalog'
import { SceneCopy } from '../i18n/scene-copy'
import { HeroHeadline } from './hero-headline'
import { Button } from './ui'

type SceneId = 'cto' | StoryId

const scenes: Record<SceneId, ComponentType<SceneProps>> = {
  compliance: ComplianceScene,
  cto: CtoScene,
  gateBuild: GateBuildScene,
  gatePlan: GatePlanScene,
  grants: GrantsScene,
  sales: SalesScene,
}

// The scenes' own beats, for their steps; the words are the catalog's.
const beats: Record<StoryId, Beat[]> = {
  compliance: complianceBeats,
  gateBuild: gateBuildBeats,
  gatePlan: gatePlanBeats,
  grants: grantsBeats,
  sales: salesBeats,
}

/**
 * One digit of the big step number: when it changes, the old digit rolls up
 * and out while the new one rolls in from below. Digits that stay the same
 * do not move.
 */
function RollingDigit({ value }: { value: string }) {
  const [shown, setShown] = useState({ current: value, previous: '' })
  useEffect(() => {
    setShown((s) => (s.current === value ? s : { current: value, previous: s.current }))
  }, [value])
  return (
    <span className="n-tour-digit">
      {shown.previous && <span className="n-tour-digit-out" key={`out-${shown.previous}-${shown.current}`}>{shown.previous}</span>}
      <span className={shown.previous ? 'n-tour-digit-in' : undefined} key={`in-${shown.current}`}>{shown.current}</span>
    </span>
  )
}

const stepNumber = (i: number) => String(i + 1).padStart(2, '0')

type Callout = { key: number; text: string; slot: number }
const calloutMs = 3200
const slots = 3

/**
 * The scene's big moments, floated over the window's edge as they happen, so
 * the eye stays on the replay: each one pops in beside the window, lingers a
 * few seconds and leaves.
 */
function Callouts({ items, done }: { items: Beat[]; done: number }) {
  const [shown, setShown] = useState<Callout[]>([])
  const seen = useRef(0)
  const count = useRef(0)

  useEffect(() => {
    if (done < seen.current) {
      seen.current = done
      setShown([])
      return
    }
    const fresh = items.slice(seen.current, done)
    seen.current = done
    if (fresh.length === 0) return
    setShown((current) => [
      ...current,
      ...fresh.map((beat) => {
        count.current += 1
        return { key: count.current, slot: count.current % slots, text: beat.text }
      }),
    ])
  }, [done, items])

  useEffect(() => {
    const oldest = shown[0]
    if (!oldest) return undefined
    const timer = window.setTimeout(() => setShown((current) => current.slice(1)), calloutMs)
    return () => window.clearTimeout(timer)
  }, [shown])

  return (
    <div aria-live="polite" className="n-tour-callouts">
      {shown.map((callout) => (
        <span className={`n-tour-callout n-tour-callout-${callout.slot}`} key={callout.key}>
          <span className="n-tour-callout-mark"><FontAwesomeIcon icon={faCheck} /></span>
          {callout.text}
        </span>
      ))}
    </div>
  )
}

// Below this width the copy and the window stack, so each block carries its
// own window instead of sharing the sticky one.
const stackedQuery = '(max-width: 1100px)'
const swapMs = 600

function useStacked() {
  // The server cannot know the width, so the first render is the wide layout
  // on both sides and the effect corrects it.
  const [stacked, setStacked] = useState(false)
  useEffect(() => {
    const query = window.matchMedia(stackedQuery)
    setStacked(query.matches)
    const onChange = () => setStacked(query.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])
  return stacked
}

/**
 * The hero and the scroll story beneath it share one window. On a wide
 * screen it stays put on the right while the blocks on the left scroll past,
 * and the block crossing the middle of the screen picks the scene it replays.
 */
function HeroTour({ apiOrigin }: { apiOrigin: string }) {
  const stacked = useStacked()
  const tour = useRef<HTMLElement>(null)

  // The opening window leans away, then settles flat as the person leaves
  // the hero. Write the visual progress without rerendering the scene timeline.
  useEffect(() => {
    const element = tour.current
    if (!element) return undefined
    let pending = 0
    const update = () => {
      pending = 0
      const progress = Math.min(1, Math.max(0, window.scrollY) / (window.innerHeight * 0.25))
      element.style.setProperty('--tour-tilt', String(1 - progress))
    }
    const schedule = () => {
      if (!pending) pending = window.requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      window.cancelAnimationFrame(pending)
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [])
  // The outgoing scene stays mounted, frozen, and fades out over the
  // incoming one, so a change of scene reads as the window's content
  // changing rather than one window replacing another. Both are set in the
  // same update, or the outgoing scene would unmount and restart.
  const [view, setView] = useState<{ active: SceneId; leaving: SceneId | null }>({ active: 'cto', leaving: null })
  const { active, leaving } = view
  const show = (scene: SceneId) => {
    setView((current) => (current.active === scene ? current : { active: scene, leaving: current.active }))
  }
  const copy = useRef<HTMLDivElement>(null)
  const words = useCopy('hero')
  const callouts = useMemo(() => {
    const entries = story.map(({ id }) => [
      id,
      beats[id].map((beat, i) => ({ ...beat, text: words.callouts[id][i] as string })),
    ])
    return Object.fromEntries(entries) as Record<StoryId, Beat[]>
  }, [words])
  const [progress, setProgress] = useState<Partial<Record<SceneId, number>>>({})
  // One stable reporter per scene, so a scene's progress effect does not
  // re-run on every render of the hero.
  const reporters = useMemo(() => {
    const entries = (Object.keys(scenes) as SceneId[]).map((id) => [
      id,
      (done: number) => setProgress((current) => (current[id] === done ? current : { ...current, [id]: done })),
    ])
    return Object.fromEntries(entries) as Record<SceneId, (done: number) => void>
  }, [])

  useEffect(() => {
    const root = copy.current
    if (!root || stacked) return undefined
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const scene = (entry.target as HTMLElement).dataset.scene as SceneId | undefined
          if (entry.isIntersecting && scene) show(scene)
        }
      },
      { rootMargin: '-45% 0px -45% 0px' },
    )
    for (const block of root.querySelectorAll('[data-scene]')) observer.observe(block)
    return () => observer.disconnect()
  }, [stacked])

  useEffect(() => {
    if (!leaving) return undefined
    const timer = window.setTimeout(() => setView((current) => ({ ...current, leaving: null })), swapMs)
    return () => window.clearTimeout(timer)
  }, [leaving, active])

  return (
    <section className="n-hero n-tour" id="top" ref={tour}>
      <div className="n-tour-grid">
        <div className="n-tour-copy" ref={copy}>
          {/* The step number stands still behind the copy and only flips. */}
          {!stacked && (
            <div aria-hidden="true" className="n-tour-numtrack">
              <div className={active === 'cto' ? 'n-tour-bignum' : 'n-tour-bignum n-tour-bignum-on'}>
                {[...stepNumber(Math.max(0, story.findIndex((item) => item.id === active)))].map((digit, i) => (
                  <RollingDigit key={i} value={digit} />
                ))}
              </div>
            </div>
          )}
          <div className="n-tour-block n-tour-intro" data-scene="cto">
            <p className="n-kicker">{words.badge}</p>
            <HeroHeadline apiOrigin={apiOrigin} />
            <p className="n-hero-text">{words.text}</p>
            <div className="n-actions">
              <Button href={contactUrl}>{words.requestInvitation}</Button>
              <Button ghost href={androidDownloadUrl} icon={faAndroid}>{words.downloadAndroid}</Button>
            </div>
            {stacked && <div className="n-tour-inline"><CtoScene playing /></div>}
          </div>
          {story.map((item, i) => {
            const Scene = scenes[item.id]
            return (
              <div
                className={active === item.id && !stacked ? 'n-tour-block n-tour-step n-tour-step-on' : 'n-tour-block n-tour-step'}
                data-scene={item.id}
                id={`tour-${item.id}`}
                key={item.id}
              >
                {stacked && <span aria-hidden="true" className="n-tour-bignum-static">{stepNumber(i)}</span>}
                <p className="n-kicker">{words.steps[item.id].kicker}</p>
                <h2 className="n-tour-title">{words.steps[item.id].title}</h2>
                <p className="n-tour-text">{words.steps[item.id].text}</p>
                {stacked && (
                  <div className="n-tour-inline">
                    <Scene onProgress={reporters[item.id]} playing />
                    <Callouts done={progress[item.id] ?? 0} items={callouts[item.id]} />
                  </div>
                )}
              </div>
            )
          })}
        </div>
        {!stacked && (
          <div className="n-tour-visual" id="product">
            <div className="n-tour-sticky">
              <div className="n-tour-stage">
                {[active, leaving].map((id) => {
                  if (!id) return null
                  const Scene = scenes[id]
                  const out = id === leaving
                  return (
                    <div className={out ? 'n-tour-scene n-tour-scene-out' : 'n-tour-scene n-tour-scene-in'} key={id}>
                      <Scene onProgress={out ? undefined : reporters[id]} playing={!out} />
                    </div>
                  )
                })}
                {active !== 'cto' && <Callouts done={progress[active] ?? 0} items={callouts[active]} key={`callouts-${active}`} />}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}

export const Hero = ({ apiOrigin }: { apiOrigin: string }) => (
  <SceneCopy>
    <HeroTour apiOrigin={apiOrigin} />
  </SceneCopy>
)
