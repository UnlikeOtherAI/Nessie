import { useEffect, useRef } from 'react'

// A few streaks of the logo's colours wander behind "Not bots. Real
// teammates." on curving paths. When one runs into a card or the edge of the
// band it splashes, and a streak of another colour flies off from the spot.
// A tap anywhere in the band sends off another one.

const colours = ['#3ff0b2', '#03a9ff', '#0266fa', '#ff2e8b', '#fcc503']
const streakCount = 4
const maxStreaks = 10
const trailPoints = 64
const maxTurn = 1.7 // radians per second

type Point = { x: number; y: number }
type Box = { left: number; top: number; right: number; bottom: number }
type Streak = { x: number; y: number; angle: number; turn: number; speed: number; colour: string; trail: Point[] }
type Ghost = { trail: Point[]; colour: string; age: number }
type Drop = { x: number; y: number; vx: number; vy: number; age: number; life: number; size: number; colour: string }
type Ring = { x: number; y: number; age: number; colour: string }

const random = (min: number, max: number) => min + Math.random() * (max - min)
const pick = <T,>(items: T[]) => items[Math.floor(Math.random() * items.length)] as T

function otherColour(colour: string) {
  return pick(colours.filter((c) => c !== colour))
}

function inside(point: Point, box: Box) {
  return point.x > box.left && point.x < box.right && point.y > box.top && point.y < box.bottom
}

export function Streaks() {
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const element = canvas.current
    const band = element?.parentElement
    const context = element?.getContext('2d')
    if (!element || !band || !context) return undefined
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined

    let width = 0
    let height = 0
    let cards: Box[] = []
    const streaks: Streak[] = []
    const ghosts: Ghost[] = []
    const drops: Drop[] = []
    const rings: Ring[] = []

    const measure = () => {
      const frame = band.getBoundingClientRect()
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      width = frame.width
      height = frame.height
      element.width = Math.round(width * ratio)
      element.height = Math.round(height * ratio)
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      cards = [...band.querySelectorAll('.n-ai-card')].map((card) => {
        const box = card.getBoundingClientRect()
        return {
          bottom: box.bottom - frame.top,
          left: box.left - frame.left,
          right: box.right - frame.left,
          top: box.top - frame.top,
        }
      })
    }

    const blocked = (point: Point) =>
      point.x < 0 || point.y < 0 || point.x > width || point.y > height || cards.some((box) => inside(point, box))

    const launch = (from: Point, angle: number, colour: string): Streak => ({
      ...from,
      angle,
      colour,
      speed: random(150, 230),
      trail: [],
      turn: random(-maxTurn, maxTurn),
    })

    const spawnFree = (colour: string) => {
      for (let tries = 0; tries < 30; tries += 1) {
        const point = { x: random(0, width), y: random(0, height) }
        if (!blocked(point)) return launch(point, random(0, Math.PI * 2), colour)
      }
      return launch({ x: width / 2, y: 40 }, random(0, Math.PI * 2), colour)
    }

    // Which way the surface that was hit faces, judged from where the streak
    // came from: the sides of a card, or the edges of the band.
    const normalAt = (before: Point, after: Point): Point => {
      if (after.x < 0) return { x: 1, y: 0 }
      if (after.x > width) return { x: -1, y: 0 }
      if (after.y < 0) return { x: 0, y: 1 }
      if (after.y > height) return { x: 0, y: -1 }
      const box = cards.find((b) => inside(after, b))
      if (!box) return { x: 0, y: -1 }
      if (before.x <= box.left) return { x: -1, y: 0 }
      if (before.x >= box.right) return { x: 1, y: 0 }
      if (before.y <= box.top) return { x: 0, y: -1 }
      return { x: 0, y: 1 }
    }

    const splash = (at: Point, normal: Point, colour: string) => {
      rings.push({ ...at, age: 0, colour })
      const facing = Math.atan2(normal.y, normal.x)
      for (let i = 0; i < 16; i += 1) {
        const angle = facing + random(-1.6, 1.6)
        const speed = random(50, 210)
        drops.push({
          ...at,
          age: 0,
          colour,
          life: random(0.45, 0.9),
          size: random(1.2, 2.8),
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
        })
      }
    }

    const step = (streak: Streak, dt: number): Streak => {
      // The turn wanders, so paths curve, straighten and now and then loop.
      streak.turn = Math.max(-maxTurn, Math.min(maxTurn, streak.turn + random(-3, 3) * dt))
      streak.angle += streak.turn * dt
      const before = { x: streak.x, y: streak.y }
      const after = {
        x: streak.x + Math.cos(streak.angle) * streak.speed * dt,
        y: streak.y + Math.sin(streak.angle) * streak.speed * dt,
      }
      if (!blocked(after)) {
        streak.x = after.x
        streak.y = after.y
        streak.trail.push(after)
        if (streak.trail.length > trailPoints) streak.trail.shift()
        return streak
      }
      const normal = normalAt(before, after)
      splash(before, normal, streak.colour)
      ghosts.push({ age: 0, colour: streak.colour, trail: streak.trail })
      // Off it goes again, mirrored from the surface with a little scatter.
      const vx = Math.cos(streak.angle)
      const vy = Math.sin(streak.angle)
      const dot = vx * normal.x + vy * normal.y
      const bounce = Math.atan2(vy - 2 * dot * normal.y, vx - 2 * dot * normal.x) + random(-0.5, 0.5)
      const start = { x: before.x + normal.x * 3, y: before.y + normal.y * 3 }
      return launch(start, bounce, otherColour(streak.colour))
    }

    const drawTrail = (trail: Point[], colour: string, fade: number) => {
      context.strokeStyle = colour
      context.lineCap = 'round'
      for (let i = 1; i < trail.length; i += 1) {
        const a = trail[i - 1] as Point
        const b = trail[i] as Point
        const share = i / trail.length
        context.globalAlpha = share * 0.85 * fade
        context.lineWidth = 0.8 + share * 3.6
        context.beginPath()
        context.moveTo(a.x, a.y)
        context.lineTo(b.x, b.y)
        context.stroke()
      }
    }

    const draw = () => {
      context.clearRect(0, 0, width, height)
      context.globalCompositeOperation = 'lighter'
      for (const ghost of ghosts) drawTrail(ghost.trail, ghost.colour, Math.max(0, 1 - ghost.age / 0.45))
      for (const streak of streaks) {
        drawTrail(streak.trail, streak.colour, 1)
        const head = streak.trail[streak.trail.length - 1]
        if (head) {
          context.globalAlpha = 0.35
          context.fillStyle = streak.colour
          context.beginPath()
          context.arc(head.x, head.y, 7, 0, Math.PI * 2)
          context.fill()
        }
      }
      for (const ring of rings) {
        const share = ring.age / 0.55
        context.globalAlpha = Math.max(0, 1 - share) * 0.8
        context.strokeStyle = ring.colour
        context.lineWidth = 2
        context.beginPath()
        context.arc(ring.x, ring.y, 4 + share * 26, 0, Math.PI * 2)
        context.stroke()
      }
      for (const drop of drops) {
        context.globalAlpha = Math.max(0, 1 - drop.age / drop.life)
        context.fillStyle = drop.colour
        context.beginPath()
        context.arc(drop.x, drop.y, drop.size, 0, Math.PI * 2)
        context.fill()
      }
      context.globalAlpha = 1
      context.globalCompositeOperation = 'source-over'
    }

    const advance = (dt: number) => {
      for (let i = 0; i < streaks.length; i += 1) streaks[i] = step(streaks[i] as Streak, dt)
      for (const ghost of ghosts) ghost.age += dt
      for (const ring of rings) ring.age += dt
      for (const drop of drops) {
        drop.age += dt
        drop.x += drop.vx * dt
        drop.y += drop.vy * dt
        drop.vx *= 1 - 2.4 * dt
        drop.vy *= 1 - 2.4 * dt
      }
      const prune = <T extends { age: number }>(list: T[], life: (item: T) => number) => {
        for (let i = list.length - 1; i >= 0; i -= 1) if ((list[i] as T).age > life(list[i] as T)) list.splice(i, 1)
      }
      prune(ghosts, () => 0.45)
      prune(rings, () => 0.55)
      prune(drops, (drop) => drop.life)
    }

    // A tap launches a streak from where it landed; on a card, from the
    // card's nearest edge, so it does not start inside something solid.
    const onTap = (event: PointerEvent) => {
      const frame = band.getBoundingClientRect()
      const at = { x: event.clientX - frame.left, y: event.clientY - frame.top }
      const colour = pick(colours)
      const card = cards.find((box) => inside(at, box))
      let from = at
      let angle = random(0, Math.PI * 2)
      if (card) {
        const edges = [
          { d: at.x - card.left, normal: { x: -1, y: 0 }, point: { x: card.left - 4, y: at.y } },
          { d: card.right - at.x, normal: { x: 1, y: 0 }, point: { x: card.right + 4, y: at.y } },
          { d: at.y - card.top, normal: { x: 0, y: -1 }, point: { x: at.x, y: card.top - 4 } },
          { d: card.bottom - at.y, normal: { x: 0, y: 1 }, point: { x: at.x, y: card.bottom + 4 } },
        ].sort((a, b) => a.d - b.d)
        const edge = edges[0]
        if (!edge) return
        from = edge.point
        angle = Math.atan2(edge.normal.y, edge.normal.x) + random(-0.6, 0.6)
        if (blocked(from)) return
      }
      rings.push({ ...from, age: 0, colour })
      streaks.push(launch(from, angle, colour))
      while (streaks.length > maxStreaks) {
        const oldest = streaks.shift()
        if (oldest) ghosts.push({ age: 0, colour: oldest.colour, trail: oldest.trail })
      }
      start()
    }

    measure()
    colours.slice(0, streakCount).forEach((colour) => streaks.push(spawnFree(colour)))

    let frame = 0
    let last = 0
    const tick = (now: number) => {
      const dt = last ? Math.min((now - last) / 1000, 0.05) : 0
      last = now
      advance(dt)
      draw()
      frame = window.requestAnimationFrame(tick)
    }
    const start = () => {
      if (frame) return
      last = 0
      frame = window.requestAnimationFrame(tick)
    }
    const stop = () => {
      window.cancelAnimationFrame(frame)
      frame = 0
    }

    // Only fly while the band is on screen.
    const watcher = new IntersectionObserver(([entry]) => (entry?.isIntersecting ? start() : stop()))
    watcher.observe(band)
    const resizer = new ResizeObserver(measure)
    resizer.observe(band)
    band.addEventListener('pointerdown', onTap)
    return () => {
      band.removeEventListener('pointerdown', onTap)
      stop()
      watcher.disconnect()
      resizer.disconnect()
    }
  }, [])

  return <canvas aria-hidden="true" className="n-streaks" ref={canvas} />
}
