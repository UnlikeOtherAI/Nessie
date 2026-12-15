import { SHOPIFY_ADMIN_CATALOG_ID, type AppSummaryRecord } from '@nessie/schemas'
import { appText } from '../../../i18n/apps'

/**
 * What the connect dialog can honestly say about an app before it probes.
 *
 * The rule this module exists for: **`authMethod` is only evidence on an entry
 * a human authored.** On a row ingested from the MCP Registry it is the column
 * default — the registry does not describe a server's auth — so 4,685 of the
 * catalogue's 5,532 rows read `none` and not one reads `oauth2`. Rendering that
 * as "This app needs no sign-in" turned a default into a promise and told
 * people that *Jira* needs no sign-in.
 *
 * Auth is discovered at connect time by the protocol itself (probe → 401 →
 * RFC 9728), so for an ingested row the dialog describes what is about to
 * happen and lets the probe answer. The probe's answer always wins once it
 * arrives, for authored rows too: a server can disagree with whatever the
 * catalogue recorded.
 */

/** Only a human-authored entry states its own auth; ingestion defaults it. */
export const catalogueStatesAuth = (app: AppSummaryRecord): boolean =>
  app.appSource !== 'mcp_registry' && app.appSource !== 'nessie_catalog'

/**
 * Who you are actually connecting to, or null when the entry names nobody.
 *
 * The catalogue's "Jira" is not Atlassian — it is `waystation.ai/jira/mcp`, a
 * third-party gateway that registered under that name, and the registry lets
 * any author pick any name. The card carries "By waystation" but the dialog did
 * not, so the one screen where a person decides to trust a server named a
 * famous company and nobody else. The name is the author's claim; the publisher
 * is what qualifies it — the same reason a trust badge is never minted from a
 * self-declared field.
 */
export const connectPublisherLine = (app: AppSummaryRecord): string | null => {
  if (!app.vendor) return null
  // A vendor's own connector that Nessie's manifest lists: Nessie reviewed the listing and its sign-in.
  if (app.nessieApp === 'connector') return appText('connect.providerReviewed', { vendor: app.vendor })
  return app.trustLevel === 'community'
    ? appText('connect.providerCommunity', { vendor: app.vendor })
    : appText('connect.providerPublished', { vendor: app.vendor })
}

/** The sentence shown before the probe answers. */
export const connectAuthExpectation = (app: AppSummaryRecord): string => {
  if (!catalogueStatesAuth(app)) {
    return appText('connect.askSignIn', { publisher: app.vendor ?? app.displayName })
  }
  if (app.id === SHOPIFY_ADMIN_CATALOG_ID) return appText('shopifyAdmin.credentials')
  if (app.authMethod === 'oauth2') return appText('connect.oauthSignIn', { name: app.displayName })
  if (app.authMethod === 'none') return appText('connect.noSignInNeeded')
  return appText('connect.needsApiKey', { name: app.displayName })
}

/** A short, scan-friendly authentication fact for the connection review. */
export const connectAuthType = (app: AppSummaryRecord): string => {
  if (!catalogueStatesAuth(app)) return appText('connect.checked')
  if (app.authMethod === 'oauth2') return appText('connect.authNeeded')
  if (app.authMethod === 'none') return appText('connect.noAuth')
  return appText('connect.keyNeeded')
}

export const ownClientInstructions = (appId: string | undefined | null, serviceAccount: boolean | undefined,
  app: string): string => appId === SHOPIFY_ADMIN_CATALOG_ID ? appText('shopifyAdmin.credentials')
    : appText(serviceAccount ? 'ownClient.serviceAccountDetail' : 'ownClient.detail', { app })
