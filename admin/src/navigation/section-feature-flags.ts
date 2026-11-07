import type { NavSectionId } from './nav-items'

/** Rollout flags; organisation roles never enable these previews. */
export const SECTION_FEATURE_FLAGS: Partial<Record<NavSectionId, 'superuser'>> = {
  finance: 'superuser',
  dev: 'superuser',
}

export const sectionFeatureEnabled = (section: string | null | undefined, isSuperAdmin: boolean): boolean =>
  SECTION_FEATURE_FLAGS[section as NavSectionId] !== 'superuser' || isSuperAdmin
