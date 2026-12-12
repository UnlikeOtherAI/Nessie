/**
 * The two shapes of identifier running text carries that need no
 * interpretation to recognise: an e-mail address and an `http(s)` link.
 *
 * Shared by the memory gate's private-source check (`@nessie/memory`
 * `privateSourceIdentifiers`), which collects them from a conversation, and the
 * Agent Store's `link.external` detector (`@nessie/team-admin`), which blocks
 * them in published text — one definition, so the two never disagree on what
 * an address is.
 *
 * Each call returns a new expression. A global `RegExp` carries `lastIndex`
 * between calls, so one shared object would be state every caller could move
 * under every other.
 */

const EMAIL_ADDRESS_SOURCE = '[^\\s@<>()]+@[^\\s@<>()]+\\.[^\\s@<>()]+'
const HTTP_URL_SOURCE = 'https?://[^\\s<>()]+'

/** `local@domain.tld`, as loosely as text writes one: anything up to whitespace, `@`, `<`, `>` or a parenthesis. */
export const emailAddressPattern = (): RegExp => new RegExp(EMAIL_ADDRESS_SOURCE, 'gu')

/** An `http://` or `https://` link, up to whitespace, `<`, `>` or a parenthesis. Case-insensitive. */
export const httpUrlPattern = (): RegExp => new RegExp(HTTP_URL_SOURCE, 'giu')
