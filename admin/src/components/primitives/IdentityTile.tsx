import type { CSSProperties, ReactNode } from 'react'

import { identityTileRadius } from '../../lib/identity-shape'

/**
 * What is drawn when there is no picture. Every identity has one — an absent
 * avatar is the ordinary case (roughly half the app catalogue, every agent
 * before its portrait generates, every person who never uploaded one), not an
 * error state.
 */
export type IdentityFallback =
  | { kind: 'initials'; text: string }
  | { kind: 'glyph'; glyph: string }
  | { kind: 'icon'; icon: ReactNode }

export type IdentityTileProps = {
  /** Rendered edge length in pixels. Drives the corner radius too. */
  size: number
  /**
   * The already-resolved picture. Callers hand this in from one of the
   * `use*AvatarUrl` hooks — this component never decides *which* source wins,
   * only how the winner is drawn.
   */
  imageUrl: string | null
  onImageLoad?: (src: string) => void
  fallback: IdentityFallback
  /** Accessible name for the picture; also the image `alt`. */
  label: string
  background?: string
  color?: string
  /** Contain for app marks and logos, cover for photographs. */
  fit?: 'contain' | 'cover'
  /** Inset applied to a contained image so a mark is not flush to the edge. */
  pad?: number
  border?: boolean
  muted?: boolean
  className?: string
  style?: CSSProperties
}

const fallbackFontSize = (size: number, kind: IdentityFallback['kind']): number =>
  Math.max(9, Math.round(size * (kind === 'glyph' ? 0.5 : 0.38)))

/**
 * The single identity picture renderer for the admin: people, agents,
 * projects, teams/teams and apps all end here.
 *
 * It owns exactly three things, which is why it exists: the shape (one
 * proportional rounded square, see identity-shape.ts), picture visibility,
 * and the fallback. Everything above it — precedence between UnlikeOtherAI, a
 * local attachment and a provider URL, which relay serves the bytes, which
 * palette colours an agent — stays in the resolving hooks, so a call site can
 * never assemble a fifth variant of the tile by hand.
 */
export const IdentityTile = ({
  size,
  imageUrl,
  onImageLoad,
  fallback,
  label,
  background,
  color,
  fit = 'cover',
  pad = 0,
  border = false,
  muted = false,
  className,
  style,
}: IdentityTileProps) => (
  <span
    aria-hidden="true"
    data-interface-identity={fallback.kind === 'glyph' ? fallback.glyph : fallback.kind === 'initials' ? fallback.text : ''}
    className={[
      'relative inline-flex flex-shrink-0 items-center justify-center overflow-hidden',
      'font-semibold leading-none',
      border ? 'border border-[color:var(--line)]' : '',
      muted ? 'opacity-60' : '',
      className ?? '',
    ].join(' ')}
    style={{
      width: size,
      height: size,
      borderRadius: identityTileRadius(size),
      background,
      color,
      fontSize: fallbackFontSize(size, fallback.kind),
      ...style,
    }}
  >
    {imageUrl && (
      <img
        key={imageUrl}
        alt={label}
        className="peer invisible absolute inset-0 h-full w-full data-[loaded]:visible"
        decoding="async"
        loading="lazy"
        onLoad={({ currentTarget }) => {
          currentTarget.toggleAttribute('data-loaded', currentTarget.naturalWidth > 0)
          if (currentTarget.naturalWidth > 0) onImageLoad?.(currentTarget.currentSrc)
        }}
        onError={({ currentTarget }) => currentTarget.removeAttribute('data-loaded')}
        src={imageUrl}
        style={{ objectFit: fit, padding: pad || undefined }}
      />
    )}
    <span className="inline-flex peer-data-[loaded]:invisible">
      {fallback.kind === 'icon' ? fallback.icon : fallback.kind === 'glyph' ? fallback.glyph : fallback.text}
    </span>
  </span>
)
