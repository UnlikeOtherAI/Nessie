const secretQueryKeys = new Set([
  'hub.verify_token', 'token', 'code', 'state', 'wsticket', 'dpop', 'access_token', 'key',
  'receipt', 'sig', 'signature', 'api_key', 'x-amz-signature',
])

const namePattern = [...secretQueryKeys].map(key => key.replaceAll('.', '\\.')).join('|')
const credentialQueryValue = new RegExp(`([?&](?:${namePattern})=)[^&#]*`, 'gi')

/** Callback path credentials must never enter request/access diagnostics. */
export const redactRequestLogUrl = (url: string): string =>
  url.replace(/(\/api\/board-sources\/webhooks\/[^/?#]+\/)[^/?#]+/gi, '$1[REDACTED]')
    .replace(/(\/api\/channel-webhooks\/)[^/?#]+/gi, '$1[REDACTED]')
    .replace(/(\/api\/outbox\/open\/)[^/?#]+/gi, '$1[REDACTED]')
    .replace(/^(\/(?:api\/shared-documents|shared)\/)[^/?#]+/i, '$1[REDACTED]')
    .replace(/(\/api\/(?:v1\/messaging\/)?devices\/)[^/?#]+/gi, '$1[REDACTED]')
    .replace(/(\/api\/newsletter\/(?:o|c|assets|unsubscribe)\/)[^/?#]+/gi, '$1[REDACTED]')
    .replace(/(\/api\/(?:newsletter\/subscribe|contact)\/confirm\/)[^/?#]+/gi, '$1[REDACTED]')
    .replace(/([?&])([^?&#=]+)=/g, (field, separator: string, key: string) => {
      // The request parser decodes parameter names before looking up credentials.
      if (!key.includes('%')) return field
      const decoded = key.replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
      return secretQueryKeys.has(decoded.toLowerCase()) ? separator + decoded + '=' : field
    })
    .replace(credentialQueryValue, '$1[REDACTED]')
