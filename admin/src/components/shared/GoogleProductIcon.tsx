import type { GoogleCapabilityId } from '@nessie/schemas'
import type { ReactElement } from 'react'

/**
 * Google's own product marks — Gmail, Calendar, Meet, Contacts, Drive, Docs,
 * Sheets and Slides — beside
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

export type GoogleProduct = 'calendar' | 'contacts' | 'docs' | 'drive' | 'gmail' | 'meet' | 'sheets' | 'slides'

// Exhaustive on purpose: a capability added to the catalog fails the admin
// typecheck until it names the product whose mark it carries.
const PRODUCT_FOR_CAPABILITY: Record<GoogleCapabilityId, GoogleProduct> = {
  'calendar.freebusy': 'calendar',
  'calendar.read': 'calendar',
  'calendar.write': 'calendar',
  'contacts.read': 'contacts',
  'docs.read': 'docs',
  'docs.write': 'docs',
  'drive.read': 'drive',
  'gmail.compose': 'gmail',
  'gmail.modify': 'gmail',
  'gmail.read': 'gmail',
  'gmail.send': 'gmail',
  'meet.create': 'meet',
  'sheets.read': 'sheets',
  'sheets.write': 'sheets',
  'slides.read': 'slides',
}

/** Docs, Sheets and Slides share one page with a folded corner; only the colours and the face differ. */
const page = (fill: string, corner: string, face: string) => (
  <>
    <path d="M29.375 0H4.406C1.983 0 0 1.98 0 4.4v57.2C0 64.02 1.983 66 4.406 66h38.188C45.017 66 47 64.02 47 61.6V17.6L29.375 0z" fill={fill} />
    <path d="M29.375 0v13.2c0 2.43 1.983 4.4 4.406 4.4H47L29.375 0z" fill={corner} />
    <path d={face} fill="#f1f1f1" />
  </>
)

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
  drive: {
    viewBox: '0 0 87.3 78',
    paths: (
      <>
        <path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da" />
        <path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0-1.2 4.5h27.5z" fill="#00ac47" />
        <path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z" fill="#ea4335" />
        <path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d" />
        <path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc" />
        <path d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00" />
      </>
    ),
  },
  docs: {
    viewBox: '0 0 47 66',
    paths: page('#4285f4', '#a1c2fa',
      'M11.75 47.667h23.5v-2.934h-23.5v2.934zm0 5.866h17.625V50.6H11.75v2.933zm0-20.533v2.933h23.5V33h-23.5zm0 8.8h23.5v-2.933h-23.5V41.8z'),
  },
  sheets: {
    viewBox: '0 0 47 66',
    paths: page('#0f9d58', '#87ceac',
      'M11.75 32.083v18.334h23.5V32.083h-23.5zm10.281 15.584h-7.343v-4.584h7.343v4.584zm0-7.334h-7.343V35.75h7.343v4.583zm10.282 7.334H24.97v-4.584h7.343v4.584zm0-7.334H24.97V35.75h7.343v4.583z'),
  },
  slides: {
    viewBox: '0 0 47 66',
    paths: page('#f4b400', '#fada80',
      'M33.781 30.25H13.22c-.808 0-1.469.66-1.469 1.467v16.5c0 .807.661 1.466 1.469 1.466h20.562c.808 0 1.469-.659 1.469-1.466v-16.5c0-.807-.661-1.467-1.469-1.467zm-1.468 14.667H14.688V35.2h17.625v9.717z'),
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

/** Monochrome Google "G" mark used for Google account settings navigation. */
export const GoogleGMark = ({ size = 16 }: { size?: number }) => (
  <svg aria-hidden="true" fill="currentColor" focusable="false" height={size} viewBox="0 0 488 512" width={size}>
    <path d="M488 261.8C488 403.3 391.1 504 248 504 110.8 504 0 393.2 0 256S110.8 8 248 8c66.8 0 123 24.5 166.3 64.9l-67.5 64.9C258.5 52.6 94.3 116.6 94.3 256c0 86.5 69.1 156.6 153.7 156.6 98.2 0 135-70.4 140.8-106.9H248v-85.3h236.1c2.3 12.7 3.9 24.9 3.9 41.4z" />
  </svg>
)
