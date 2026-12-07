import type { AccountantPackageModel } from './finance-accountant-package.js'
import { centralAccountantProfiles } from './finance-accountant-countries/central.js'
import { northAccountantProfiles } from './finance-accountant-countries/north.js'
import { southAccountantProfiles } from './finance-accountant-countries/south.js'
import { westAccountantProfiles } from './finance-accountant-countries/west.js'

const profiles = [
  ...centralAccountantProfiles, ...northAccountantProfiles, ...southAccountantProfiles, ...westAccountantProfiles,
].sort((left, right) => left.country.localeCompare(right.country, 'en'))

/** The national research covers 2026 reporting periods. Preserve that version when a new year is researched. */
export function countryAccountantPackageModels(base: AccountantPackageModel): AccountantPackageModel[] {
  return profiles.map(profile => ({
    ...base,
    id: 'accountant-' + profile.country.toLowerCase(),
    country: profile.country,
    version: 1,
    effectiveFrom: '2026-01',
    effectiveUntil: '2026-12',
    parts: [
      ...base.parts,
      ...profile.schedules.map(schedule => ({ ...schedule, fields: [...schedule.fields] })),
    ],
    accountantReview: [...profile.review],
  }))
}
