import { customThemeNavigation, customThemeColour, type CustomThemeUpload } from '@nessie/schemas'

/** Authored theme artwork, distinct from the directory-owned team and account identities. */
export const ThemeLogo = ({ theme, className = '', kind = 'organization' }: {
  theme: CustomThemeUpload; className?: string; kind?: 'organization' | 'team'
}) => {
  const logo = theme.logos?.[kind]
  return logo ? <span className={`inline-flex shrink-0 items-center justify-center px-2 py-1 ${className}`}
    style={{ backgroundColor: customThemeColour(customThemeNavigation(theme.manifest).colors.rail) }}>
    <img alt={theme.manifest.name} className={`block object-contain ${kind === 'team' ? 'h-9 w-9' : 'h-6 w-36'}`}
      src={`data:image/png;base64,${logo.data}`} width={logo.width} height={logo.height} />
  </span> : null
}
