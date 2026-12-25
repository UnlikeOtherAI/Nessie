import { IdentityTile } from '../../components/primitives/IdentityTile'
import { helperPortraitUrl, type FamilyHelperName } from './assets'

/** A family helper's portrait, drawn by the shared identity tile. */
export const HelperPortrait = ({ helper, label, size = 56 }: {
  helper: FamilyHelperName
  /** The helper's name as the family calls it; also the image's alternative text. */
  label: string
  size?: number
}) => (
  <IdentityTile
    background="var(--fam-surface)"
    color="var(--family-ink)"
    fallback={{ kind: 'initials', text: label.slice(0, 1).toUpperCase() }}
    fit="contain"
    imageUrl={helperPortraitUrl(helper, size)}
    label={label}
    size={size}
  />
)
