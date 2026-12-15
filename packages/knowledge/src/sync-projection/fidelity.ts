import { renderBlocks } from './canonical-html.js'
import { parseDocumentHtml, type FidelityLossReason, type ParsedDocument } from './document-model.js'
import { blocksToMarkdown, markdownToDocumentHtml } from './html-markdown.js'

/**
 * Whether a rich-text page survives the trip to a `.md` file and back.
 *
 * The rule is the plan's, stated over one normaliser:
 *
 *   exact ⇔ normalizeHtml(markdownToHtml(htmlToMarkdown(H))) === normalizeHtml(H)
 *           and H holds nothing Markdown cannot carry.
 *
 * `normalizeHtml` is the contract: it reads HTML the way the knowledge editor
 * does (see `document-model.ts` for every rule) and writes it in the editor's
 * shape. Two bodies that normalise alike look alike in Nessie, so a page whose
 * round trip normalises back to itself loses nothing a person could see when a
 * local edit is written back. A page that does not is mirrored read-only, and
 * a local edit of it is kept beside the file instead of uploaded.
 *
 * Wikilinks, widget embeds, note anchors and foreign elements make a page
 * lossy explicitly, before the comparison, so the reason can be shown to the
 * person; `round_trip_mismatch` names everything else (underline, merged or
 * header-column table cells, a table without a header row, emphasis Markdown
 * cannot delimit, an ordered-list `type`, and so on).
 */

export type DocumentFidelity = 'exact' | 'lossy'

export type DocumentFidelityReport = {
  readonly fidelity: DocumentFidelity
  /** Sorted, unique; empty exactly when `fidelity` is `exact`. */
  readonly reasons: readonly FidelityLossReason[]
}

/** Stored document HTML in normal form: the comparison key and the shape sync writes. */
export const normalizeHtml = (html: string | null | undefined): string =>
  renderBlocks(parseDocumentHtml(html ?? '').blocks)

/** The fidelity of an already-parsed body, and the Markdown it was judged by. */
export const fidelityOfParsed = (parsed: ParsedDocument): DocumentFidelityReport & { markdown: string } => {
  const markdown = blocksToMarkdown(parsed.blocks)
  const reasons = new Set(parsed.findings)
  if (markdownToDocumentHtml(markdown) !== renderBlocks(parsed.blocks)) reasons.add('round_trip_mismatch')
  return {
    fidelity: reasons.size === 0 ? 'exact' : 'lossy',
    markdown,
    reasons: [...reasons].sort(),
  }
}

export const documentFidelityReport = (html: string | null | undefined): DocumentFidelityReport => {
  const { fidelity, reasons } = fidelityOfParsed(parseDocumentHtml(html ?? ''))
  return { fidelity, reasons }
}

export const documentFidelity = (html: string | null | undefined): DocumentFidelity =>
  documentFidelityReport(html).fidelity
