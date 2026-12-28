import { useId } from 'react'
import type { T3LocalProjectIcon, T3LocalProjectIconColor } from '@nessie/schemas'

export const PROJECT_BADGE_STYLES: Record<T3LocalProjectIconColor, { bg: string; fg: string }> = {
  gray: { bg: 'rgba(107, 114, 128, 0.22)', fg: '#9ca3af' },
  red: { bg: 'rgba(239, 68, 68, 0.22)', fg: '#f87171' },
  orange: { bg: 'rgba(249, 115, 22, 0.22)', fg: '#fb923c' },
  amber: { bg: 'rgba(245, 158, 11, 0.22)', fg: '#fbbf24' },
  yellow: { bg: 'rgba(234, 179, 8, 0.22)', fg: '#facc15' },
  lime: { bg: 'rgba(132, 204, 22, 0.22)', fg: '#a3e635' },
  green: { bg: 'rgba(34, 197, 94, 0.22)', fg: '#4ade80' },
  emerald: { bg: 'rgba(16, 185, 129, 0.22)', fg: '#34d399' },
  teal: { bg: 'rgba(20, 184, 166, 0.22)', fg: '#2dd4bf' },
  cyan: { bg: 'rgba(6, 182, 212, 0.22)', fg: '#22d3ee' },
  sky: { bg: 'rgba(14, 165, 233, 0.22)', fg: '#38bdf8' },
  blue: { bg: 'rgba(59, 130, 246, 0.22)', fg: '#60a5fa' },
  indigo: { bg: 'rgba(99, 102, 241, 0.22)', fg: '#818cf8' },
  violet: { bg: 'rgba(139, 92, 246, 0.22)', fg: '#a78bfa' },
  purple: { bg: 'rgba(168, 85, 247, 0.22)', fg: '#c084fc' },
  fuchsia: { bg: 'rgba(217, 70, 239, 0.22)', fg: '#e879f9' },
  pink: { bg: 'rgba(236, 72, 153, 0.22)', fg: '#f472b6' },
  rose: { bg: 'rgba(244, 63, 94, 0.22)', fg: '#fb7185' },
}

export const ProjectBadge = ({
  monogram,
  color = 'sky',
  icon,
  isScratch,
  dimmed = false,
}: {
  monogram?: string
  color?: T3LocalProjectIconColor
  icon?: T3LocalProjectIcon | null
  isScratch?: boolean
  dimmed?: boolean
}) => {
  const scratch = isScratch || (icon?.kind === 'lucide' && icon.name === 'message-square-dashed')
  if (scratch) {
    return (
      <span
        aria-hidden="true"
        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px]"
        style={{ color: 'var(--tx3)', opacity: dimmed ? 0.65 : 0.85 }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          <path d="M8 9h8M8 13h5" />
        </svg>
      </span>
    )
  }
  if (icon?.kind === 'emoji') {
    return (
      <span aria-hidden="true" className="inline-flex h-5 w-5 shrink-0 items-center justify-center text-xs leading-none">
        {icon.emoji}
      </span>
    )
  }
  const palette = PROJECT_BADGE_STYLES[color] ?? PROJECT_BADGE_STYLES.sky
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] text-[10px] font-bold tracking-tight"
      style={{ backgroundColor: palette.bg, color: palette.fg, opacity: dimmed ? 0.72 : 1 }}
    >
      {(monogram ?? 'T3').slice(0, 2).toUpperCase()}
    </span>
  )
}

export const MachineGlyph = () => (
  <svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" className="shrink-0 opacity-75">
    <rect x="2" y="3" width="12" height="8.5" rx="1.5" />
    <path d="M5.5 13.5h5M8 11.5v2" strokeLinecap="round" />
  </svg>
)

export const PullRequestGlyph = () => (
  <svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
    <circle cx="4.5" cy="4" r="1.5" />
    <circle cx="4.5" cy="12" r="1.5" />
    <circle cx="11.5" cy="12" r="1.5" />
    <path d="M4.5 5.5v5M11.5 10.5V7a2 2 0 0 0-2-2H8" />
    <path d="M9.5 3.5 8 5l1.5 1.5" />
  </svg>
)

/** Provider / model icon matching T3 Code mobile's ProviderIcon.tsx. */
export const T3ProviderIcon = ({ provider, model, size = 14 }: {
  provider?: string | null
  model?: string | null
  size?: number
}) => {
  const gradId = useId()
  const key = (provider ?? '').trim().toLowerCase()
  const label = model ? `${provider ?? 'model'} · ${model}` : (provider ?? 'AI model')

  if (key.includes('antigravity') || key.includes('gemini')) {
    return (
      <span title={label} className="inline-flex shrink-0 items-center">
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-label={label}>
          <defs>
            <linearGradient id={gradId} x1="3" y1="20" x2="21" y2="4" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#3b82f6" />
              <stop offset="50%" stopColor="#6366f1" />
              <stop offset="100%" stopColor="#38bdf8" />
            </linearGradient>
          </defs>
          <path
            d="M12 3.2c1.4 0 2.5.9 3.2 2.4l5.4 12.6c.4.9-.3 1.8-1.2 1.8-.6 0-1.1-.3-1.4-.9l-2.1-4.1c-1.1-2.1-2.5-3.2-3.9-3.2s-2.8 1.1-3.9 3.2L6 19.1c-.3.6-.8.9-1.4.9-.9 0-1.6-.9-1.2-1.8L8.8 5.6C9.5 4.1 10.6 3.2 12 3.2Z"
            fill={`url(#${gradId})`}
          />
        </svg>
      </span>
    )
  }

  if (key.includes('claude') || key.includes('anthropic')) {
    return (
      <span title={label} className="inline-flex shrink-0 items-center">
        <svg width={size} height={size} viewBox="0 0 256 257" fill="none" aria-label={label}>
          <path
            fill="#D97757"
            d="m50.228 170.321 50.357-28.257.843-2.463-.843-1.361h-2.462l-8.426-.518-28.775-.778-24.952-1.037-24.175-1.296-6.092-1.297L0 125.796l.583-3.759 5.12-3.434 7.324.648 16.202 1.101 24.304 1.685 17.629 1.037 26.118 2.722h4.148l.583-1.685-1.426-1.037-1.101-1.037-25.147-17.045-27.22-18.017-14.258-10.37-7.713-5.25-3.888-4.925-1.685-10.758 7-7.713 9.397.649 2.398.648 9.527 7.323 20.35 15.75L94.817 91.9l3.889 3.24 1.555-1.102.195-.777-1.75-2.917-14.453-26.118-15.425-26.572-6.87-11.018-1.814-6.61c-.648-2.723-1.102-4.991-1.102-7.778l7.972-10.823L71.42 0 82.05 1.426l4.472 3.888 6.61 15.101 10.694 23.786 16.591 32.34 4.861 9.592 2.592 8.879.973 2.722h1.685v-1.556l1.36-18.211 2.528-22.36 2.463-28.776.843-8.1 4.018-9.722 7.971-5.25 6.222 2.981 5.12 7.324-.713 4.73-3.046 19.768-5.962 30.98-3.889 20.739h2.268l2.593-2.593 10.499-13.934 17.628-22.036 7.778-8.749 9.073-9.657 5.833-4.601h11.018l8.1 12.055-3.628 12.443-11.342 14.388-9.398 12.184-13.48 18.147-8.426 14.518.778 1.166 2.01-.194 30.46-6.481 16.462-2.982 19.637-3.37 8.88 4.148.971 4.213-3.5 8.62-20.998 5.184-24.628 4.926-36.682 8.685-.454.324.519.648 16.526 1.555 7.065.389h17.304l32.21 2.398 8.426 5.574 5.055 6.805-.843 5.184-12.962 6.611-17.498-4.148-40.83-9.721-14-3.5h-1.944v1.167l11.666 11.406 21.387 19.314 26.767 24.887 1.36 6.157-3.434 4.86-3.63-.518-23.526-17.693-9.073-7.972-20.545-17.304h-1.36v1.814l4.73 6.935 25.017 37.59 1.296 11.536-1.814 3.76-6.481 2.268-7.13-1.297-14.647-20.544-15.1-23.138-12.185-20.739-1.49.843-7.194 77.448-3.37 3.953-7.778 2.981-6.48-4.925-3.436-7.972 3.435-15.749 4.148-20.544 3.37-16.333 3.046-20.285 1.815-6.74-.13-.454-1.49.194-15.295 20.999-23.267 31.433-18.406 19.702-4.407 1.75-7.648-3.954.713-7.064 4.277-6.286 25.47-32.405 15.36-20.092 9.917-11.6-.065-1.686h-.583L44.07 198.125l-12.055 1.555-5.185-4.86.648-7.972 2.463-2.593 20.35-13.999-.064.065Z"
          />
        </svg>
      </span>
    )
  }

  if (key.includes('acp')) {
    return (
      <span title={label} className="inline-flex shrink-0 items-center text-[color:var(--tx2)]">
        <svg width={size + 2} height={Math.round(size * 0.55)} viewBox="0 0 576 220" fill="none" aria-label={label}>
          <path
            fill="currentColor"
            d="M568.003 115.821 517.278 27.966C507.183 10.482 489.084.023 468.894.023c-20.167 0-38.22 10.413-48.338 27.852L343.251 161.75H242.755c-6.525 0-12.369-3.365-15.62-9.004-3.274-5.639-3.274-12.369 0-18.03l50.726-87.855c3.251-5.639 9.094-9.027 15.62-9.027 6.525 0 12.346 3.365 15.62 9.027l3.024 5.229a6.81 6.81 0 0 0 5.911 3.411c2.433 0 4.707-1.319 5.912-3.433l13.437-23.555c1.41-2.479 1.137-5.571-.682-7.753C325.699 7.57 309.874 0 293.322 0c-.66 0-1.319 0-2.001.045-19.281.705-36.561 11.141-46.247 27.898l-44.859 77.714-44.405-76.509C145.465 11.209 126.594.023 106.608.023c-.659 0-1.319 0-2.001.045-19.28.705-36.56 11.141-46.246 27.898L7.658 115.821c-13.915 24.078-8.526 52.999 13.392 71.938 8.844 7.663 20.554 11.869 32.968 11.869h94.63c2.433 0 4.684-1.296 5.912-3.411l13.96-24.191a6.81 6.81 0 0 0 0-6.821c-1.228-2.115-3.479-3.411-5.912-3.411H56.042c-6.526 0-12.369-3.365-15.62-9.004-3.275-5.638-3.275-12.368 0-18.03l50.725-87.854c3.252-5.639 9.095-9.027 15.62-9.027 6.526 0 12.346 3.365 15.62 9.027l72.439 125.62c.205.364.432.682.705 1 3.229 5.139 7.299 9.959 12.255 14.256 8.845 7.662 20.554 11.869 32.968 11.869h80.67l-5.843 10.118a6.81 6.81 0 0 0 0 6.821c1.228 2.114 3.478 3.41 5.911 3.41h27.944c2.432 0 4.683-1.296 5.911-3.41l9.049-15.689 2.774-4.433.114-.205 85.99-149.334c3.251-5.639 9.095-9.027 15.62-9.027 6.526 0 12.369 3.365 15.62 9.027l50.726 87.855c3.251 5.639 3.274 12.391 0 18.03-3.252 5.639-9.095 9.027-15.62 9.027H418.669c-2.433 0-4.684 1.296-5.912 3.41l-13.983 24.192a6.81 6.81 0 0 0 0 6.821c1.228 2.114 3.479 3.41 5.912 3.41H518.21c21.6 0 41.085-11.436 50.816-29.83 9.027-17.053 8.64-37.22-1.045-54Z"
          />
        </svg>
      </span>
    )
  }

  if (key.includes('terminal')) {
    return (
      <span title={label} className="inline-flex shrink-0 items-center text-[color:var(--tx2)]">
        <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-label={label}>
          <path d="m4 5.5 3 2.5-3 2.5M8.5 11H12" />
        </svg>
      </span>
    )
  }

  if (key.includes('codex') || key.includes('openai') || key.includes('gpt')) {
    return (
      <span title={label} className="inline-flex shrink-0 items-center text-[color:var(--tx2)] opacity-80">
        <svg width={size} height={size} viewBox="100 100 411 411" fill="none" aria-label={label}>
          <path
            fill="currentColor"
            fillRule="evenodd"
            clipRule="evenodd"
            d="M252.794 108.802C289.191 99.0484 326.265 110.305 351.148 135.135C385.113 126.072 422.85 134.862 449.492 161.505C476.136 188.149 484.925 225.888 475.862 259.85V259.854C500.696 284.735 511.95 321.81 502.198 358.207C492.447 394.602 464.161 421.084 430.215 430.217C421.083 464.162 394.603 492.448 358.206 502.199C321.812 511.951 284.734 500.693 259.852 475.864C225.887 484.927 188.15 476.137 161.507 449.495C134.864 422.851 126.073 385.111 135.136 351.149C110.304 326.266 99.0496 289.192 108.801 252.795C118.552 216.4 146.84 189.918 180.784 180.785C189.917 146.841 216.396 118.553 252.794 108.802ZM374.292 407.145C374.292 411.271 372.092 415.086 368.517 417.148L283.723 466.102C302.487 480.585 327.555 486.459 352.217 479.852C386.997 470.532 410.068 439.312 410.555 405.006V317.717C410.555 315.08 409.125 312.621 406.843 311.303L374.292 292.509V407.145ZM251.868 415.897C248.296 417.959 243.893 417.959 240.317 415.897L155.526 366.942C152.366 390.436 159.811 415.08 177.866 433.136H177.863C203.325 458.594 241.896 462.962 271.85 446.232L347.449 402.586C349.735 401.268 351.148 398.8 351.148 396.163V358.579L251.868 415.897ZM368.602 220.628C366.319 219.309 363.474 219.318 361.191 220.637L328.641 239.431L427.921 296.749C431.496 298.811 433.697 302.627 433.697 306.752V404.661C455.622 395.654 473.244 376.881 479.851 352.218C489.169 317.442 473.668 281.85 444.201 264.274L368.602 220.628ZM177.303 206.34C155.377 215.348 137.756 234.122 131.148 258.783C121.832 293.561 137.331 329.153 166.799 346.727L242.398 390.373C244.68 391.692 247.525 391.684 249.807 390.366L282.357 371.572L183.078 314.253C179.504 312.189 177.303 308.375 177.303 304.251V206.34ZM259.849 279.145V331.858L305.5 358.213L351.15 331.858V279.145L305.5 252.789L259.849 279.145ZM327.276 144.9C308.512 130.418 283.445 124.543 258.782 131.15C224.002 140.471 200.931 171.691 200.445 205.995V293.286C200.445 295.923 201.875 298.381 204.158 299.7L236.707 318.493V203.856C236.707 199.731 238.909 195.916 242.483 193.853L327.276 144.9ZM433.137 177.867C407.675 152.407 369.103 148.038 339.149 164.769L263.55 208.415C261.265 209.734 259.852 212.202 259.852 214.838V252.423L359.132 195.105C362.703 193.041 367.108 193.041 370.682 195.105L455.473 244.06C458.635 220.567 451.189 195.922 433.135 177.867H433.137Z"
          />
        </svg>
      </span>
    )
  }

  // Neutral fallback for unknown or missing provider
  return (
    <span title={label} className="inline-flex shrink-0 items-center text-[color:var(--tx3)]">
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-label={label}>
        <circle cx="8" cy="8" r="5.5" />
        <circle cx="8" cy="8" r="1.5" fill="currentColor" />
      </svg>
    </span>
  )
}

/** T3 Code's own mark, on a square so it stands in a menu's icon lane. */
const T3_MARK =
  'M33.4509 93V47.56H15.5309V37H64.3309V47.56H46.4109V93H33.4509ZM86.7253 93.96C82.832 93.96 78.9653 93' +
  '.4533 75.1253 92.44C71.2853 91.3733 68.032 89.88 65.3653 87.96L70.4053 78.04C72.5386 79.5867 75.0186' +
  ' 80.8133 77.8453 81.72C80.672 82.6267 83.5253 83.08 86.4053 83.08C89.6586 83.08 92.2186 82.44 94.085' +
  '3 81.16C95.952 79.88 96.8853 78.12 96.8853 75.88C96.8853 73.7467 96.0586 72.0667 94.4053 70.84C92.75' +
  '2 69.6133 90.0853 69 86.4053 69H80.4853V60.44L96.0853 42.76L97.5253 47.4H68.1653V37H107.365V45.4L91.' +
  '8453 63.08L85.2853 59.32H89.0453C95.9253 59.32 101.125 60.8667 104.645 63.96C108.165 67.0533 109.925' +
  ' 71.0267 109.925 75.88C109.925 79.0267 109.099 81.9867 107.445 84.76C105.792 87.48 103.259 89.6933 9' +
  '9.8453 91.4C96.432 93.1067 92.0586 93.96 86.7253 93.96Z'

export const T3Mark = ({ size = 18 }: { size?: number }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="15.53 18.28 94.39 94.39" fill="currentColor"
    className="shrink-0"><path d={T3_MARK} /></svg>
)
