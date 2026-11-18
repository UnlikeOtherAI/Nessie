import { z } from 'zod'

import type { AppSummaryRecord } from './apps.js'

/**
 * How far Nessie vouches for an app, said in one chip with one of four words.
 *
 * Three vocabularies used to reach a person here — the record's trust level,
 * the Nessie catalogue's approval and authorship flags, and the curators'
 * classification — and an imported app could carry two chips and a sentence
 * repeating them. They answer one question before connecting: has Nessie
 * checked this? So they fold into one state, decided here and nowhere else:
 * the Apps page, the conversational connection card and `app_search` all read
 * this one function.
 */
export const AppTrustStateSchema = z.enum(['reviewed', 'made', 'notReviewed', 'blocked'])
export type AppTrustState = z.infer<typeof AppTrustStateSchema>

export type AppTrustFacts = Pick<AppSummaryRecord, 'appSource' | 'classification' | 'madeByNessie'
  | 'nessieApproved' | 'trustLevel'> & Partial<Pick<AppSummaryRecord, 'nessieApp'>>

/**
 * Blocked wins; then Nessie's own manifest, which is the authority for its
 * rows (`nessieApp`): a connector is a vendor's server Nessie reviewed, every
 * other kind is Nessie's own; then a current Nessie review (the catalogue's
 * approval, a curator's endorsement or a passed content check); then Nessie
 * authorship. A curator's classification replaces the legacy trust level it
 * was written over, so an old "verified" row never reads as reviewed. A Nessie
 * catalogue app says the same with its own approval and authorship flags
 * instead.
 */
export const appTrustState = (app: AppTrustFacts): AppTrustState => {
  if (app.trustLevel === 'blocked') return 'blocked'
  if (app.nessieApp) return app.nessieApp === 'connector' ? 'reviewed' : 'made'
  const classification = app.appSource === 'nessie_catalog' ? undefined : app.classification
  if (app.nessieApproved || classification === 'nessie_approved' || classification === 'checked') return 'reviewed'
  if (app.madeByNessie || classification === 'nessie_made' || (!classification && app.trustLevel === 'nessie')) {
    return 'made'
  }
  return 'notReviewed'
}
