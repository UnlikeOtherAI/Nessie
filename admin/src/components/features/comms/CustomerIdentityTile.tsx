import { IdentityTile } from '../../primitives/IdentityTile'

export const CustomerIdentityTile = ({ name, size = 30 }: { name: string; size?: number }) => {
  const initials = name.trim().split(/\s+/u).slice(0, 2).map((part) => part[0] ?? '').join('').toUpperCase()
  return (
    <IdentityTile
      background="var(--overlay)"
      color="var(--tx)"
      fallback={{ kind: 'initials', text: initials || '?' }}
      imageUrl={null}
      label={name}
      size={size}
    />
  )
}
