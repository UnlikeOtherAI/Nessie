/** Callback path credentials must never enter request/access diagnostics. */
export const redactRequestLogUrl = (url: string): string =>
  url.replace(/(\/api\/board-sources\/webhooks\/[^/?#]+\/)[^/?#]+/gi, '$1[REDACTED]')
    .replace(/(\/api\/channel-webhooks\/)[^/?#]+/gi, '$1[REDACTED]')
    .replace(/(\/api\/outbox\/open\/)[^/?#]+/gi, '$1[REDACTED]')
    .replace(/^(\/(?:api\/shared-documents|shared)\/)[^/?#]+/i, '$1[REDACTED]')
    .replace(/(\/api\/devices\/)[^/?#]+/gi, '$1[REDACTED]')
    .replace(/(\/api\/newsletter\/(?:c|assets|unsubscribe)\/)[^/?#]+/gi, '$1[REDACTED]')
    .replace(/(\/api\/(?:newsletter\/subscribe|contact)\/confirm\/)[^/?#]+/gi, '$1[REDACTED]')
    .replace(/([?&])(?:hub\.verify_token|token|code|state|wsTicket|dpop|access_token|key)=[^&#]*/gi, (match, separator: string) => separator + match.slice(separator.length).split('=')[0] + '=[REDACTED]')
