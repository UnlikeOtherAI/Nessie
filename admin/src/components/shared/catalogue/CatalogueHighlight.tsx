export type HighlightSegment = { match: boolean; text: string }

/** A store's search starts at two characters; one letter matches everything and marks nothing useful. */
export const CATALOGUE_SEARCH_MIN_LENGTH = 2

/**
 * Splits a string around every case-insensitive occurrence of the query, so the
 * renderer can mark the matched runs without building a regex from user input.
 */
export const highlightSegments = (text: string, query: string): HighlightSegment[] => {
  const needle = query.trim().toLowerCase()
  if (needle.length < CATALOGUE_SEARCH_MIN_LENGTH) return [{ match: false, text }]

  const segments: HighlightSegment[] = []
  const haystack = text.toLowerCase()
  let cursor = 0

  for (
    let found = haystack.indexOf(needle);
    found !== -1;
    found = haystack.indexOf(needle, cursor)
  ) {
    if (found > cursor) segments.push({ match: false, text: text.slice(cursor, found) })
    segments.push({ match: true, text: text.slice(found, found + needle.length) })
    cursor = found + needle.length
  }

  if (cursor < text.length) segments.push({ match: false, text: text.slice(cursor) })
  return segments.length > 0 ? segments : [{ match: false, text }]
}

/** A card's text with the live search term marked in place, so a result explains itself. */
export const CatalogueHighlight = ({ query, text }: { query: string; text: string }) => (
  <>
    {highlightSegments(text, query).map((segment, index) =>
      segment.match ? (
        <mark
          className="rounded-sm bg-[color:var(--accent-soft)] px-0.5 text-[color:var(--thinking)]"
          key={`${index}-${segment.text}`}
        >
          {segment.text}
        </mark>
      ) : (
        <span key={`${index}-${segment.text}`}>{segment.text}</span>
      ),
    )}
  </>
)
