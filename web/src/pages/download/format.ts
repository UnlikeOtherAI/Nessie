// Sizes, dates and lists as the reader's language writes them.

/** A file size in whole megabytes: "25 MB". */
export const megabytes = (bytes: number, tag: string): string =>
  new Intl.NumberFormat(tag, { maximumFractionDigits: 0, style: 'unit', unit: 'megabyte' })
    .format(Math.max(1, Math.round(bytes / 1_000_000)))

/** A release date without a time: "7 November 2026". UTC, so every reader sees the same day. */
export const longDate = (instant: string, tag: string): string =>
  new Intl.DateTimeFormat(tag, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(instant))

/** "Mac and Windows". */
export const listOf = (items: string[], tag: string): string =>
  new Intl.ListFormat(tag, { style: 'long', type: 'conjunction' }).format(items)
