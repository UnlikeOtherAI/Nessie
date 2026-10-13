import {
  faBan,
  faCircleCheck,
  faCircleQuestion,
  faShieldHalved,
  faUsers,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { AppTrustLevel, CatalogClassification } from '@nessie/schemas'
import { appClassificationBadge, type AppTrustIconId } from './app-trust'
import { AppIconBadge } from './AppIconBadge'
import { Pill } from '../../primitives/Pill'

const ICONS: Record<AppTrustIconId, IconDefinition> = {
  shield: faShieldHalved,
  verified: faCircleCheck,
  community: faUsers,
  unknown: faCircleQuestion,
  blocked: faBan,
}

type AppTrustBadgeProps = {
  /** Cards use the compact version; the detail hero keeps the named chip. */
  iconOnly?: boolean
  trustLevel: AppTrustLevel
  classification?: CatalogClassification
}

// Who published this. The detail hero keeps the named chip; a card uses the
// same model as an icon-only badge so its compactness never erases the meaning.
export const AppTrustBadge = ({ iconOnly = false, trustLevel, classification }: AppTrustBadgeProps) => {
  const badge = appClassificationBadge(trustLevel, classification)

  if (iconOnly) {
    return (
      <AppIconBadge
        description={badge.description}
        icon={ICONS[badge.iconId]}
        label={badge.label}
        testId={`app-trust-${trustLevel}`}
        tone={badge.tone}
      />
    )
  }

  return (
    <Pill
      className="gap-1 shrink-0 font-medium"
      tone={badge.tone}
      uppercase={false}
    >
      <FontAwesomeIcon className="h-2.5 w-2.5" icon={ICONS[badge.iconId]} />
      {badge.label}
      {/* The named detail chip is already readable; its description completes
          the otherwise short provenance label for assistive technology. */}
      <span className="sr-only">{`: ${badge.description}`}</span>
    </Pill>
  )
}
