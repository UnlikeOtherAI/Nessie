/**
 * The public website. Production also serves the sign-in page on this origin
 * (`/login`), which is what lets that page read the same signed-in team list
 * the homepage shows.
 */
export const NESSIE_WEBSITE_ORIGIN = 'https://nessie.works'

/** Where the documentation starts. */
export const NESSIE_DOCS_URL = `${NESSIE_WEBSITE_ORIGIN}/docs`

/** The page that offers every published app, for the visitor's own device first. */
export const NESSIE_DOWNLOAD_URL = `${NESSIE_WEBSITE_ORIGIN}/download`
