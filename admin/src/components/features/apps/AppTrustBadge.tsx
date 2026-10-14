import {
  faBan,
  faCircleCheck,
  faCircleQuestion,
  faIdBadge,
  faShieldHalved,
  faUsers,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { AppTrustLevel, CatalogClassification } from '@nessie/schemas'
import { appClassificationBadge, type AppTrustIconId } from './app-trust'
import { AppIconBadge } from './AppIconBadge'
import { Pill } from '../../primitives/Pill'
import { appText } from '../../../i18n/apps'

const ICONS: Record<AppTrustIconId, IconDefinition> = {
  shield: faShieldHalved,
  verified: faCircleCheck,
  publisher: faIdBadge,
  community: faUsers,
  unknown: faCircleQuestion,
  blocked: faBan,
}

type AppTrustBadgeProps = {
  /** Cards use the compact version; the detail hero keeps the named chip. */
  iconOnly?: boolean
  trustLevel: AppTrustLevel
  nessieApproved?: boolean
  madeByNessie?: boolean
  classification?: CatalogClassification
}

// Who published this. The detail hero keeps the named chip; a card uses the
// same model as an icon-only badge so its compactness never erases the meaning.
export const AppTrustBadge = ({
  iconOnly = false, trustLevel, classification, nessieApproved = false, madeByNessie = false,
}: AppTrustBadgeProps) => {
  const badge = nessieApproved || madeByNessie ? {
    iconId: nessieApproved ? 'verified' as const : 'shield' as const,
    label: appText(nessieApproved ? 'catalog.approved' : 'catalog.madeByNessie'),
    description: [
      nessieApproved ? appText('catalog.approvedHelp') : null,
      madeByNessie ? appText('catalog.madeByNessieHelp') : null,
    ].filter(Boolean).join(' '),
    tone: nessieApproved ? 'success' as const : 'accent' as const,
  } : appClassificationBadge(trustLevel, classification)

  if (iconOnly) {
    return (
      <AppIconBadge
        description={badge.description}
        icon={ICONS[badge.iconId]}
        label={nessieApproved && madeByNessie
          ? `${badge.label} · ${appText('catalog.madeByNessie')}` : badge.label}
        testId={`app-trust-${trustLevel}`}
        tone={badge.tone}
      />
    )
  }

  return (
    <>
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
      {nessieApproved && madeByNessie ? (
        <Pill className="gap-1 shrink-0 font-medium" tone="accent" uppercase={false}>
          <FontAwesomeIcon className="h-2.5 w-2.5" icon={faShieldHalved} />
          {appText('catalog.madeByNessie')}
          <span className="sr-only">{`: ${appText('catalog.madeByNessieHelp')}`}</span>
        </Pill>
      ) : null}
    </>
  )
}
