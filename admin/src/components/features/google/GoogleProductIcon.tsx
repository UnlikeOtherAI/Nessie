import type { GoogleCapabilityId } from '@nessie/schemas'
import type { ReactElement } from 'react'

/**
 * Google's own product marks — Gmail, Calendar, Meet and Contacts — beside
 * each Google permission, so a person reading the list sees which service a
 * permission opens before reading its words. The one drawing for the first
 * connection picker, an account's Permissions and the in-chat request card.
 *
 * The marks are Google's full-colour 2020 icons (Contacts' 2022 one), drawn
 * inline rather than fetched: a permission list must not wait on, or leak a
 * request to, a third-party image host. They are decorative — the row's label
 * already says what the permission does — so they stay out of the
 * accessibility tree.
 */

export type GoogleProduct = 'calendar' | 'contacts' | 'gmail' | 'meet'

// Exhaustive on purpose: a capability added to the catalog fails the admin
// typecheck until it names the product whose mark it carries.
const PRODUCT_FOR_CAPABILITY: Record<GoogleCapabilityId, GoogleProduct> = {
  'calendar.freebusy': 'calendar',
  'calendar.read': 'calendar',
  'calendar.write': 'calendar',
  'contacts.read': 'contacts',
  'gmail.compose': 'gmail',
  'gmail.modify': 'gmail',
  'gmail.read': 'gmail',
  'gmail.send': 'gmail',
  'meet.create': 'meet',
}

const MARKS: Record<GoogleProduct, { viewBox: string; paths: ReactElement }> = {
  gmail: {
    viewBox: '52 42 88 66',
    paths: (
      <>
        <path d="M58 108h14V74L52 59v43c0 3.32 2.69 6 6 6" fill="#4285f4" />
        <path d="M120 108h14c3.32 0 6-2.69 6-6V59l-20 15" fill="#34a853" />
        <path d="M120 48v26l20-15v-8c0-7.42-8.47-11.65-14.4-7.2" fill="#fbbc04" />
        <path d="M72 74V48l24 18 24-18v26L96 92" fill="#ea4335" />
        <path d="M52 51v8l20 15V48l-5.6-4.2c-5.94-4.45-14.4-.22-14.4 7.2" fill="#c5221f" />
      </>
    ),
  },
  calendar: {
    viewBox: '0 0 200 200',
    paths: (
      <g transform="translate(3.75 3.75)">
        <path d="M148.882,43.618l-47.368-5.263l-57.895,5.263L38.355,96.25l5.263,52.632l52.632,6.579l52.632-6.579 l5.263-53.947L148.882,43.618z" fill="#fff" />
        <path d="M65.211,125.276c-3.934-2.658-6.658-6.539-8.145-11.671l9.132-3.763c0.829,3.158,2.276,5.605,4.342,7.342 c2.053,1.737,4.553,2.592,7.474,2.592c2.987,0,5.553-0.908,7.697-2.724s3.224-4.132,3.224-6.934c0-2.868-1.132-5.211-3.395-7.026 s-5.105-2.724-8.5-2.724h-5.276v-9.039H76.5c2.921,0,5.382-0.789,7.382-2.368c2-1.579,3-3.737,3-6.487 c0-2.447-0.895-4.395-2.684-5.855s-4.053-2.197-6.803-2.197c-2.684,0-4.816,0.711-6.395,2.145s-2.724,3.197-3.447,5.276 l-9.039-3.763c1.197-3.395,3.395-6.395,6.618-8.987c3.224-2.592,7.342-3.895,12.342-3.895c3.697,0,7.026,0.711,9.974,2.145 c2.947,1.434,5.263,3.421,6.934,5.947c1.671,2.539,2.5,5.382,2.5,8.539c0,3.224-0.776,5.947-2.329,8.184 c-1.553,2.237-3.461,3.947-5.724,5.145v0.539c2.987,1.25,5.421,3.158,7.342,5.724c1.908,2.566,2.868,5.632,2.868,9.211 s-0.908,6.776-2.724,9.579c-1.816,2.803-4.329,5.013-7.513,6.618c-3.197,1.605-6.789,2.421-10.776,2.421 C73.408,129.263,69.145,127.934,65.211,125.276z" fill="#1a73e8" />
        <path d="M121.25,79.961l-9.974,7.25l-5.013-7.605l17.987-12.974h6.895v61.197h-9.895L121.25,79.961z" fill="#1a73e8" />
        <path d="M148.882,196.25l47.368-47.368l-23.684-10.526l-23.684,10.526l-10.526,23.684L148.882,196.25z" fill="#ea4335" />
        <path d="M33.092,172.566l10.526,23.684h105.263v-47.368H43.618L33.092,172.566z" fill="#34a853" />
        <path d="M12.039-3.75C3.316-3.75-3.75,3.316-3.75,12.039v136.842l23.684,10.526l23.684-10.526V43.618h105.263 l10.526-23.684L148.882-3.75H12.039z" fill="#4285f4" />
        <path d="M-3.75,148.882v31.579c0,8.724,7.066,15.789,15.789,15.789h31.579v-47.368H-3.75z" fill="#188038" />
        <path d="M148.882,43.618v105.263h47.368V43.618l-23.684-10.526L148.882,43.618z" fill="#fbbc04" />
        <path d="M196.25,43.618V12.039c0-8.724-7.066-15.789-15.789-15.789h-31.579v47.368H196.25z" fill="#1967d2" />
      </g>
    ),
  },
  meet: {
    viewBox: '0 0 87.5 72',
    paths: (
      <>
        <path d="M49.5 36l8.53 9.75 11.47 7.33 2-17.02-2-16.64-11.69 6.44z" fill="#00832d" />
        <path d="M0 51.5V66c0 3.315 2.685 6 6 6h14.5l3-10.96-3-9.54-9.95-3z" fill="#0066da" />
        <path d="M20.5 0L0 20.5l10.55 3 9.95-3 2.95-9.41z" fill="#e94235" />
        <path d="M20.5 20.5H0v31h20.5z" fill="#2684fc" />
        <path d="M82.6 8.68L69.5 19.42v33.66l13.16 10.79c1.97 1.54 4.85.135 4.85-2.37V11c0-2.535-2.945-3.925-4.91-2.32zM49.5 36v15.5h-29V72h43c3.315 0 6-2.685 6-6V53.08z" fill="#00ac47" />
        <path d="M63.5 0h-43v20.5h29V36l20-16.57V6c0-3.315-2.685-6-6-6z" fill="#ffba00" />
      </>
    ),
  },
  contacts: {
    viewBox: '0 0 500 500',
    paths: (
      <>
        <path d="M199 244c-89 0-161 71-161 160v67c0 16 13 29 29 29h77l77-256z" fill="#86a9ff" />
        <path d="M462 349c0-58-48-105-106-105h-77v256h77c58 0 106-47 106-106" fill="#578cff" />
        <path d="M115 349c0-58 48-105 106-105h58c58 0 106 47 106 105v45c0 59-48 106-106 106H144c-16 0-29-13-29-29z" fill="#0057cc" />
        <circle cx="250" cy="99.4" fill="#0057cc" r="99.4" />
      </>
    ),
  },
}

/** The mark of the Google product a capability grants access to. */
export const GoogleCapabilityIcon = ({
  capabilityId,
  className,
  size = 20,
}: {
  capabilityId: GoogleCapabilityId
  className?: string
  size?: number
}) => <GoogleProductMark className={className} product={PRODUCT_FOR_CAPABILITY[capabilityId]} size={size} />

/**
 * One Google product's own mark. Mail draws Gmail's from here rather than a
 * second copy of the drawing (MailProviderMark).
 */
export const GoogleProductMark = ({
  className,
  product,
  size = 20,
}: {
  className?: string
  product: GoogleProduct
  size?: number
}) => {
  const mark = MARKS[product]
  return (
    <svg
      aria-hidden="true"
      className={['shrink-0', className ?? ''].filter(Boolean).join(' ')}
      data-google-product={product}
      focusable="false"
      height={size}
      viewBox={mark.viewBox}
      width={size}
      xmlns="http://www.w3.org/2000/svg"
    >
      {mark.paths}
    </svg>
  )
}
