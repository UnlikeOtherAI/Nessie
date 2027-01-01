import { useTranslation } from 'react-i18next'
import { PUBLIC_FORM_LOCATION_CREDIT, type PublicFormLocation } from '@nessie/schemas'

import { countryName } from '../../../../lib/countries'

/** "Brno, South Moravian, Czechia" in the reader's language; empty when no part is known. */
export const publicFormPlace = ({ city, country, region }: PublicFormLocation, language: string): string => [
  city, region === city ? null : region, country ? countryName(country, language) : null,
].filter(Boolean).join(', ')

/** Roughly where a message or a signup came from; nothing when its form did not record it. */
export const PublicFormLocationText = ({ location }: { location: PublicFormLocation | null }) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  if (!location) return null
  const place = publicFormPlace(location, i18n.language)
  return <span>{place ? t('forms.location.known', { place }) : t('forms.location.unknown')}</span>
}

/** The credit the database's licence asks for, on a screen that shows a place from it. */
export const PublicFormLocationCredit = ({ locations }: { locations: ReadonlyArray<PublicFormLocation | null> }) => (
  locations.some((location) => location?.country) ? (
    <a className="text-xs text-[color:var(--tx3)] underline" href={PUBLIC_FORM_LOCATION_CREDIT.url} rel="noreferrer"
      target="_blank">{PUBLIC_FORM_LOCATION_CREDIT.label}</a>
  ) : null
)
