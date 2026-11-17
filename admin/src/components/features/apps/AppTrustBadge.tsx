import {
  faBan,
  faCircleCheck,
  faCircleQuestion,
  faShieldHalved,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { appTrustBadge, type AppTrustIconId, type AppTrustOrigin, type AppTrustState } from './app-trust'
import { AppIconBadge } from './AppIconBadge'
import { Pill } from '../../primitives/Pill'

const ICONS: Record<AppTrustIconId, IconDefinition> = {
  verified: faCircleCheck,
  shield: faShieldHalved,
  unknown: faCircleQuestion,
  blocked: faBan,
}

type AppTrustBadgeProps = {
  /** Cards use the compact version; the detail hero keeps the named chip. */
  iconOnly?: boolean
  /** False where the hero already says the chip's sentence beside it. */
  describe?: boolean
  /** A built-in connector's row says so rather than claiming Nessie made the service. */
  origin?: AppTrustOrigin
  state: AppTrustState
}

// How far Nessie vouches for this app. The detail hero keeps the named chip;
// a card uses the same model as an icon-only badge so its compactness never
// erases the meaning.
export const AppTrustBadge = ({ describe = true, iconOnly = false, origin, state }: AppTrustBadgeProps) => {
  const badge = appTrustBadge(state, origin)
  if (iconOnly) {
    return (
      <AppIconBadge
        description={badge.description}
        icon={ICONS[badge.iconId]}
        label={badge.label}
        testId={`app-trust-${state}`}
        tone={badge.tone}
      />
    )
  }
  return (
    <Pill className="gap-1 shrink-0 font-medium" data-testid={`app-trust-${state}`} tone={badge.tone} uppercase={false}>
      <FontAwesomeIcon className="h-2.5 w-2.5" icon={ICONS[badge.iconId]} />
      {badge.label}
      {/* The named chip is already readable; its sentence completes the short
          label for assistive technology. */}
      {describe ? <span className="sr-only">{`: ${badge.description}`}</span> : null}
    </Pill>
  )
}
