/**
 * The one Companies House key this deployment has
 * (docs/deployment/configuration.md → "Business registers"). Everything that
 * reads the UK register takes it from here, or null when it is not set.
 */
export const companiesHouseApiKey = (env: Record<string, string | undefined> = process.env): string | null =>
  env.NESSIE_COMPANIES_HOUSE_API_KEY?.trim() || null
