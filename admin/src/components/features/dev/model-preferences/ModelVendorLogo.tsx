import { useId } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faAws,
  faCloudflare,
  faGithub,
  faMeta,
  faMicrosoft,
} from '@fortawesome/free-brands-svg-icons'
import type { DevModelVendor } from '@nessie/schemas/dev-model-preferences'

const ANTHROPIC_RAYS = Array.from({ length: 12 }, (_, index) => {
  const angle = (index * Math.PI) / 6 + 0.09
  const radius = index % 2 ? 9 : 10.2
  const x1 = (12 + 2.2 * Math.cos(angle)).toFixed(2)
  const y1 = (12 + 2.2 * Math.sin(angle)).toFixed(2)
  const x2 = (12 + radius * Math.cos(angle)).toFixed(2)
  const y2 = (12 + radius * Math.sin(angle)).toFixed(2)
  return `M${x1} ${y1}L${x2} ${y2}`
})

const brandIconFor = (slugOrName: string) => {
  const lower = slugOrName.toLowerCase()
  if (lower.includes('llama') || lower.includes('meta')) return faMeta
  if (lower.includes('github') || lower.includes('copilot')) return faGithub
  if (lower.includes('bedrock') || lower.includes('nova') || lower.includes('aws')) return faAws
  if (lower.includes('phi') || lower.includes('azure') || lower.includes('microsoft')) return faMicrosoft
  if (lower.includes('cloudflare')) return faCloudflare
  return null
}

/**
 * Reusable vendor brand mark for Dev model cards and priority rows.
 * Brand identity marks sit outside the UI outline icon library by design.
 */
export const ModelVendorLogo = ({
  vendor,
  name,
  muted = false,
  size = 22,
}: {
  vendor: DevModelVendor
  name: string
  muted?: boolean
  size?: number
}) => {
  const gradId = useId()
  const boxClass = `inline-grid h-6 w-6 shrink-0 place-items-center text-[color:var(--tx)] ${muted ? 'opacity-45' : ''}`

  if (vendor === 'anthropic') {
    return (
      <span aria-hidden="true" className={boxClass}>
        <svg fill="none" height={size} viewBox="0 0 24 24" width={size}>
          <g stroke="var(--brand-anthropic)" strokeLinecap="round" strokeWidth="2.3">
            {ANTHROPIC_RAYS.map((d) => <path d={d} key={d} />)}
          </g>
        </svg>
      </span>
    )
  }

  if (vendor === 'google') {
    const id = `gem-${gradId}`
    return (
      <span aria-hidden="true" className={boxClass}>
        <svg fill="none" height={size} viewBox="0 0 24 24" width={size}>
          <defs>
            <linearGradient gradientUnits="userSpaceOnUse" id={id} x1="3" x2="20" y1="20" y2="4">
              <stop offset=".1" stopColor="var(--brand-google-1)" />
              <stop offset=".3" stopColor="var(--brand-google-2)" />
              <stop offset=".46" stopColor="var(--brand-google-3)" />
              <stop offset=".62" stopColor="var(--brand-google-4)" />
              <stop offset="1" stopColor="var(--brand-google-5)" />
            </linearGradient>
          </defs>
          <path
            d="M12 1.2c.7 6 4.8 10.1 10.8 10.8-6 .7-10.1 4.8-10.8 10.8C11.3 16.8 7.2 12.7 1.2 12 7.2 11.3 11.3 7.2 12 1.2Z"
            fill={`url(#${id})`}
          />
        </svg>
      </span>
    )
  }

  if (vendor === 'openai') {
    return (
      <span aria-hidden="true" className={boxClass}>
        <svg fill="none" height={size} viewBox="0 0 24 24" width={size}>
          <g stroke="currentColor" strokeWidth="1.7">
            {[0, 60, 120].map((rot) => (
              <rect height="20" key={rot} rx="4.1" transform={`rotate(${rot} 12 12)`} width="8.2" x="7.9" y="2" />
            ))}
          </g>
        </svg>
      </span>
    )
  }

  if (vendor === 'xai') {
    return (
      <span aria-hidden="true" className={boxClass}>
        <svg fill="none" height={size} viewBox="0 0 24 24" width={size}>
          <g stroke="currentColor" strokeLinecap="round" strokeWidth="2.2">
            <path d="M17.6 6.3A8 8 0 0 0 5.3 16.4" />
            <path d="M8.2 19A8 8 0 0 0 19.3 8.7" />
            <path d="M3.5 21.5 21 3" />
          </g>
        </svg>
      </span>
    )
  }

  if (vendor === 'muse') {
    const id = `mus-${gradId}`
    return (
      <span aria-hidden="true" className={boxClass}>
        <svg fill="none" height={size} viewBox="0 0 24 24" width={size}>
          <defs>
            <linearGradient gradientUnits="userSpaceOnUse" id={id} x1="2" x2="22" y1="12" y2="12">
              <stop offset="0" stopColor="var(--brand-muse-start)" />
              <stop offset="1" stopColor="var(--brand-muse-end)" />
            </linearGradient>
          </defs>
          <path
            d="M12 12C9.8 8.2 8.3 6.5 6.3 6.5 3.9 6.5 2.2 9.5 2.2 13s1.4 4.5 3 4.5C7.5 17.5 9 15.5 12 12Zm0 0c2.2-3.8 3.7-5.5 5.7-5.5 2.4 0 4.1 3 4.1 6.5s-1.4 4.5-3 4.5C16.5 17.5 15 15.5 12 12Z"
            stroke={`url(#${id})`}
            strokeLinejoin="round"
            strokeWidth="2.6"
          />
        </svg>
      </span>
    )
  }

  const brandIcon = brandIconFor(name)
  if (brandIcon) {
    return (
      <span aria-hidden="true" className={boxClass}>
        <FontAwesomeIcon className="h-[18px] w-[18px]" icon={brandIcon} />
      </span>
    )
  }

  const letter = (name.trim()[0] ?? '?').toUpperCase()
  return (
    <span aria-hidden="true" className={boxClass}>
      <span className="grid h-[22px] w-[22px] place-items-center rounded-md bg-[color:var(--accent-soft)] text-xs font-bold text-[color:var(--thinking)]">
        {letter}
      </span>
    </span>
  )
}
