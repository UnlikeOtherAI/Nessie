import type { PresenceState } from '../../lib/api-client'

/** `unknown` is for server-derived agent readiness, never a human presence. */
export type PresenceBadgeState = PresenceState | 'unknown'

type PresenceBadgeProps = {
  // Focus mode replaces the ordinary solid online dot with an intentional
  // hollow ring. It is a status marker, not a second availability state.
  focusModeEnabled?: boolean
  state: PresenceBadgeState
  // Dot diameter in px.
  size?: number
  // Colour of the separating ring — should match the background the dot sits on.
  ringColor?: string
  // Width of the separating ring. Navigation uses a wider cutout so the badge
  // appears to emerge from the sidebar rather than sit on top of the avatar.
  ringWidth?: number
}

// Human presence stays three-state: green online, amber away, muted offline.
// Local-agent readiness additionally uses the muted question marker for a
// server-declared unknown state; it is not a human presence assertion.
// Every mark carries its state as `data-presence`, which the browser suites read.
export const PresenceBadge = ({
  focusModeEnabled = false,
  state,
  size = 10,
  ringColor = 'var(--panel)',
  ringWidth = 2,
}: PresenceBadgeProps) => {
  const base = {
    width: size,
    height: size,
    boxShadow: `0 0 0 ${ringWidth}px ${ringColor}`,
  }

  if (focusModeEnabled) {
    return (
      <span
        aria-hidden
        data-presence={state}
        className="block"
        style={{
          ...base,
          background: '#ffffff',
          borderRadius: '50%',
          display: 'block',
          position: 'relative',
        }}
      >
        <span
          style={{
            borderRadius: '50%',
            inset: 1,
            border: '1px dashed var(--success)',
            position: 'absolute',
          }}
        />
      </span>
    )
  }

  if (state === 'online') {
    return (
      <span
        aria-hidden
        data-presence={state}
        className="block rounded-full"
        style={{ ...base, background: 'var(--success)' }}
      />
    )
  }

  if (state === 'offline') {
    return (
      <span
        aria-hidden
        data-presence={state}
        className="block rounded-full"
        style={{ ...base, background: ringColor, border: '1.5px solid var(--muted)' }}
      />
    )
  }

  if (state === 'away') {
    return (
      <span
        aria-hidden
        data-presence={state}
        className="flex items-center justify-center rounded-full"
        style={{ ...base, background: 'var(--warning)', color: 'var(--ink)' }}
      >
        <svg
          fill="none"
          height={Math.round(size * 0.66)}
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.5"
          viewBox="0 0 10 10"
          width={Math.round(size * 0.66)}
        >
          <path d="M3 3.4 H7 L3 6.6 H7" />
        </svg>
      </span>
    )
  }

  return (
    <span
      aria-hidden
      data-presence={state}
      className="flex items-center justify-center rounded-full"
      style={{ ...base, background: 'var(--overlay-weak)', border: '1.5px solid var(--muted)', color: 'var(--tx3)' }}
    >
      <svg
        fill="none"
        height={Math.round(size * 0.66)}
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.5"
        viewBox="0 0 10 10"
        width={Math.round(size * 0.66)}
      >
        <path d="M5 2.5 v3.2 M5 7.5 h.01" />
      </svg>
    </span>
  )
}
