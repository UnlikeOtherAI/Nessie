import type { NavSectionId } from './nav-items'

/** Rollout flags; organisation roles never enable these previews. */
export const SECTION_FEATURE_FLAGS: Partial<Record<NavSectionId, 'superuser'>> = {
  finance: 'superuser',
  dev: 'superuser',
}

/**
 * Sections a deployment switches off for everyone, read from `GET /api/auth/me`
 * `features`: Tables follows `features.tables` (`NESSIE_TEAM_DATA`). Absent
 * reads as off. Its rail item, phone tab and native tab go, and its routes
 * answer the shared not-found page.
 */
export const SECTION_DEPLOYMENT_SWITCHES: Partial<Record<NavSectionId, 'tables'>> = {
  tables: 'tables',
}

/** What decides whether a section is open to the person signed in. */
export type SectionAdmission = {
  isSuperAdmin: boolean
  features?: { tables?: boolean } | null
}

/** How a section answers: open, a preview this person may not see (sent home), or switched off (not found). */
export type SectionAnswer = 'open' | 'redirect' | 'notFound'

export const sectionAnswer = (section: string | null | undefined, admission: SectionAdmission): SectionAnswer => {
  const switched = SECTION_DEPLOYMENT_SWITCHES[section as NavSectionId]
  if (switched && admission.features?.[switched] !== true) return 'notFound'
  if (SECTION_FEATURE_FLAGS[section as NavSectionId] === 'superuser' && !admission.isSuperAdmin) return 'redirect'
  return 'open'
}

export const sectionFeatureEnabled = (section: string | null | undefined, admission: SectionAdmission): boolean =>
  sectionAnswer(section, admission) === 'open'
