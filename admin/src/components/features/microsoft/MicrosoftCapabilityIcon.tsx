import type { MicrosoftCapabilityId, MicrosoftProduct } from '@nessie/schemas'
import { getMicrosoftCapability } from '@nessie/schemas/microsoft-capabilities'
import { Icon, type IconName } from '../../primitives/icons'

const PRODUCT_ICON: Record<MicrosoftProduct, IconName> = {
  'microsoft-excel': 'spreadsheet',
  'microsoft-teams': 'conversations',
  onedrive: 'cloud',
  'outlook-calendar': 'calendar',
  'outlook-mail': 'mail',
  sharepoint: 'folder',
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
      <Icon name={PRODUCT_ICON[product]} size={size >= 20 ? 'md' : 'sm'} />
    </span>
  )
}
