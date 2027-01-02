import { useTranslation } from 'react-i18next'
import { PUBLIC_FORM_LOCATION_CREDIT, type PublicFormLocation } from '@nessie/schemas'

import { countryName } from '../../../../lib/countries'

/** "Brno, South Moravian, Czechia" in the reader's language; empty when no part is known. */
export const publicFormPlace = ({ city, country, region }: PublicFormLocation, language: string): string => [
  city, region === city ? null : region, country ? countryName(country, language) : null,
].filter(Boolean).join(', ')

/** Roughly where a message or a signup came from, and its IP address; nothing its form did not record. */
export const PublicFormLocationText = ({ row: { ipAddress, location } }: {
  row: { ipAddress: string | null; location: PublicFormLocation | null }
}) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const place = location ? publicFormPlace(location, i18n.language) : ''
  return (
    <>
      {location ? <span>{place ? t('forms.location.known', { place }) : t('forms.location.unknown')}</span> : null}
      {ipAddress ? <span className="break-all">{t('forms.location.ipAddress', { address: ipAddress })}</span> : null}
    </>
  )
}

/** The credit the database's licence asks for, on a screen that shows a place from it. */
export const PublicFormLocationCredit = ({ locations }: { locations: ReadonlyArray<PublicFormLocation | null> }) => (
  locations.some((location) => location?.country) ? (
    <a className="text-xs text-[color:var(--tx3)] underline" href={PUBLIC_FORM_LOCATION_CREDIT.url} rel="noreferrer"
      target="_blank">{PUBLIC_FORM_LOCATION_CREDIT.label}</a>
  ) : null
)
