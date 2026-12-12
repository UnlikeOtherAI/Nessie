/**
 * A link's address as the email may carry it: a web, mail or phone address
 * (`NEWSLETTER_RICH_TEXT.schemes`). What a person types is rarely the whole
 * thing — "acme.com" is a web address they did not finish, "hello@acme.com" a
 * mail one — so those are completed; anything else is not a link.
 */
export const toLinkAddress = (typed: string): string | null => {
  const value = typed.trim()
  if (!value || /\s/.test(value)) return null
  if (/^(https?:\/\/|mailto:|tel:)\S+$/i.test(value)) return value
  // Any other scheme (`javascript:`, `data:`, `ftp:`) is refused, not completed.
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return null
  if (/^[^@/]+@[^@/]+\.[^@/]+$/.test(value)) return `mailto:${value}`
  return /^[^/]+\.[^/]+/.test(value) ? `https://${value}` : null
}
