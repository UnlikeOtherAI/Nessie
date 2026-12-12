import { useEffect, useRef, useState } from 'react'

// Pictures and short videos of the real product on a docs page or an article
// (skills/product-docs/SKILL.md). The files live in `web/public/media/<page>/`;
// the words — alt text and caption — come from the page's catalog, so every
// language describes the same picture in its own words.

type MediaSize = { height: number; width: number }

type DocFigureProps = MediaSize & {
  alt: string
  caption?: string
  /** The same screen captured on a phone, shown instead on a narrow viewport. */
  narrow?: MediaSize & { src: string }
  src: string
}

/** A screenshot, cropped to what the text beside it is about. */
export const DocFigure = ({ alt, caption, height, narrow, src, width }: DocFigureProps) => {
  const image = <img alt={alt} decoding="async" height={height} loading="lazy" src={src} width={width} />
  return (
    <figure className="n-doc-figure">
      {narrow ? (
        <picture>
          <source height={narrow.height} media="(max-width: 600px)" srcSet={narrow.src} width={narrow.width} />
          {image}
        </picture>
      ) : image}
      {caption ? <figcaption>{caption}</figcaption> : null}
    </figure>
  )
}

const reducedMotionQuery = '(prefers-reduced-motion: reduce)'

/**
 * A short, silent demo of a feature at work. It plays only while it is on
 * screen; a reader who asked for less motion gets its poster and the player's
 * controls, and starts it themselves.
 */
export const DocVideo = ({ caption, height, label, poster, src, width }: MediaSize & {
  caption?: string
  /** What the video shows, for a reader who cannot see it. */
  label: string
  poster: string
  src: string
}) => {
  const ref = useRef<HTMLVideoElement | null>(null)
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    const query = window.matchMedia(reducedMotionQuery)
    const update = () => setReduced(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  useEffect(() => {
    const video = ref.current
    if (!video) return undefined
    // React does not write `muted` into server-rendered markup, and a browser
    // only plays a video by itself when it is muted.
    video.muted = true
    if (reduced) {
      video.pause()
      return undefined
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) void video.play().catch(() => undefined)
      else video.pause()
    }, { threshold: 0.35 })
    observer.observe(video)
    return () => observer.disconnect()
  }, [reduced])
  return (
    <figure className="n-doc-figure n-doc-video">
      <video
        aria-label={label}
        controls={reduced}
        height={height}
        loop
        muted
        playsInline
        poster={poster}
        preload="metadata"
        ref={ref}
        src={src}
        width={width}
      />
      {caption ? <figcaption>{caption}</figcaption> : null}
    </figure>
  )
}
