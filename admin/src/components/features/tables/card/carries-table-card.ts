import { readTableCardRef } from '@nessie/schemas'
import { useTablesEnabled } from '../useTablesEnabled'

// The conversation feed is in the start-up script; the card and the Tables
// hooks behind it are not. This is all the feed needs to know before it loads
// the card: whether the message carries one this viewer is shown.
// docs/standards/build-and-release.md → "Hosted admin delivery and the bundle budget"

/** Whether a message carries a table card this viewer is shown; its text is then the card's plain-text twin. */
export const useCarriesTableCard = (metadata: Record<string, unknown> | undefined): boolean =>
  useTablesEnabled() && readTableCardRef(metadata) !== null
