import {
  faCalendarDays,
  faCloud,
  faComments,
  faEnvelope,
  faFolderTree,
  faTableCells,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { type MicrosoftCapabilityId, type MicrosoftProduct } from '@nessie/schemas'
import { getMicrosoftCapability } from '@nessie/schemas/microsoft-capabilities'

/**
 * Which Microsoft 365 product a permission opens, as a plain product glyph
 * beside it — Microsoft's own marks are not redrawn here. The one drawing for
 * the first-connection picker, an account's Permissions and the in-chat
 * request card. Decorative: the row's label already says what it does.
 */

const PRODUCT_ICON: Record<MicrosoftProduct, IconDefinition> = {
  'outlook-mail': faEnvelope,
  'outlook-calendar': faCalendarDays,
  'microsoft-teams': faComments,
  onedrive: faCloud,
  sharepoint: faFolderTree,
  'microsoft-excel': faTableCells,
}

export const MicrosoftCapabilityIcon = ({
  capabilityId,
  size = 20,
}: {
  capabilityId: MicrosoftCapabilityId
  size?: number
}) => {
  const product = getMicrosoftCapability(capabilityId).product
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center text-[color:var(--tx2)]"
      data-microsoft-product={product}
      style={{ height: size, width: size }}
    >
      <FontAwesomeIcon icon={PRODUCT_ICON[product]} style={{ height: size * 0.8, width: size * 0.8 }} />
    </span>
  )
}
