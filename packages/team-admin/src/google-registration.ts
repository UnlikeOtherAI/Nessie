import { loadConfig } from '@nessie/config'
import { approvedGoogleCapabilitiesFrom, type GoogleCapabilityId } from '@nessie/schemas'

/**
 * The Google capabilities this installation's Google sign-in client is
 * approved for, read from the operator's setting on every call
 * (`integrations.googleApprovedCapabilities`, docs/standards/google-workspace.md
 * → "Approved capabilities"). The API offers and requests only these; the
 * credential chokepoint refuses any other before a token is touched.
 */
export const approvedGoogleCapabilities = (): ReadonlySet<GoogleCapabilityId> =>
  approvedGoogleCapabilitiesFrom(loadConfig().integrations.googleApprovedCapabilities)
