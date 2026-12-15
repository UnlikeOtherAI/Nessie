import {
  NEWSLETTER_EMAIL_METRICS as M,
  emptyNewsletterDocument,
  newsletterPreviewContext,
  renderNewsletterHtml,
} from '@nessie/schemas'

/**
 * The sent email's own stylesheet: the table defaults and what a narrow
 * screen changes (`renderNewsletterHtml`'s one `<style>`). The blocks the
 * renderer draws on the canvas carry its classes, so the canvas takes the
 * rules from the same place instead of writing them a second time.
 */
export const emailStylesheet = (): string => {
  const html = renderNewsletterHtml(emptyNewsletterDocument(), newsletterPreviewContext({
    language: 'en-GB', logoUrl: null, pictureUrl: () => null, postalAddress: '', previewText: '', subject: '', teamName: '',
  }))
  return /\n<style>\n([\s\S]*?)\n<\/style><\/head>/.exec(html)?.[1] ?? ''
}

/** The email's own blocks: the drop zone the card holds, each of its children a block's wrapper. */
const ROWS = '.nl-card > [data-puck-dropzone]'
const ROW = `${ROWS} > *`
/** A row that reaches the card's edges: a band, and a hero in the email itself. */
const WIDE = `${ROWS} > :has(> .nl-agent-block > .nl-wide)`
const BEFORE_WIDE = `${ROWS} > :has(+ :has(> .nl-agent-block > .nl-wide))`
const PHONE = `@media (max-width: ${M.width + 20}px)`

/**
 * The canvas's own stylesheet, inside its frame: the rich text's flow (the
 * same gaps `newsletterRichTextHtml` writes inline), the gap between blocks,
 * the card's rows and its wide rows (the spacing `renderNewsletterHtml` gives
 * them), the columns and what each does on a phone, and the empty picture
 * frame. The frame is the email and not the admin, so its few greys are an
 * email's and no admin token reaches in.
 */
export const canvasCss = (): string => `
*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; }
${emailStylesheet()}
[data-puck-dropzone] { display: flex; flex-direction: column; gap: ${M.blockGap}px; }
${ROWS} { gap: 0; }
${ROW} { padding: ${M.blockGap}px ${M.cardPadding}px 0; }
${ROWS} > :first-child, ${WIDE} + * { padding-top: ${M.cardPadding}px; }
${ROWS} > :last-child, ${BEFORE_WIDE} { padding-bottom: ${M.cardPadding}px; }
${WIDE} { padding: 0; }
${ROWS} > :first-child > .nl-agent-block > .nl-wide {
  border-top-left-radius: ${M.cardRadius}px; border-top-right-radius: ${M.cardRadius}px; overflow: hidden;
}
${ROWS} > :last-child > .nl-agent-block > .nl-wide {
  border-bottom-left-radius: ${M.cardRadius}px; border-bottom-right-radius: ${M.cardRadius}px; overflow: hidden;
}
.nl-text p, .nl-text ul, .nl-text ol, .nl-text blockquote { margin: 12px 0 0 0; }
.nl-text > :first-child, .nl-text [contenteditable] > :first-child, .nl-text li > p { margin-top: 0; }
.nl-text ul, .nl-text ol { padding: 0 0 0 24px; }
.nl-text li { margin: 0 0 4px 0; }
.nl-text blockquote { padding: 0 0 0 12px; border-left: 3px solid #d1d5db; }
.nl-text a { color: var(--nl-link); text-decoration: underline; }
.nl-element img { max-width: 100%; }
.nl-columns { display: grid; gap: ${M.columnGap}px; }
.nl-columns > * { min-width: 0; }
.nl-columns-flip { direction: rtl; }
.nl-columns-flip > * { direction: ltr; }
.nl-picture-empty {
  align-items: center; background: #f3f4f6; border: 1px dashed #c4c8cf; border-radius: 4px; color: #6b7280;
  display: flex; font-size: 13px; height: 180px; justify-content: center; text-align: center;
}
.nl-empty { color: #6b7280; font-size: 14px; margin: 0; padding: ${M.cardPadding}px ${M.cardPadding}px 12px; text-align: center; }
${PHONE} {
  ${ROW} { padding-left: ${M.cardPaddingPhone}px; padding-right: ${M.cardPaddingPhone}px; }
  ${ROWS} > :first-child, ${WIDE} + * { padding-top: ${M.cardPaddingPhone}px; }
  ${ROWS} > :last-child, ${BEFORE_WIDE} { padding-bottom: ${M.cardPaddingPhone}px; }
  ${WIDE} { padding: 0; }
  .nl-columns-stack { grid-template-columns: 1fr !important; gap: ${M.blockGap}px; direction: ltr; }
  .nl-columns-pair { grid-template-columns: 1fr 1fr !important; gap: ${M.blockGap / 2}px; direction: ltr; }
}
`
