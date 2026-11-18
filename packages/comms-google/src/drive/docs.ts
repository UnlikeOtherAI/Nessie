import { DOCS_API_BASE, requestJson, type FetchLike } from '../http.js'

/**
 * Google Docs through the Docs API, on the person's own token. Reading needs
 * only `documents.readonly`, so a person can let an agent read a document they
 * link to without opening their whole Drive.
 */

const authJson = (accessToken: string): Record<string, string> => ({
  authorization: `Bearer ${accessToken}`,
  'content-type': 'application/json',
})

/**
 * The text runs of the body and of table cells one level deep; styles, images
 * and suggestions are left at Google. A document's first tab is its body.
 */
const READ_FIELDS = 'documentId,title,revisionId,body(content(paragraph(elements(textRun/content)),'
  + 'table(tableRows(tableCells(content(paragraph(elements(textRun/content))))))))'

/** Even with the field mask, a long document's JSON is several times its text. */
const DOCUMENT_MAX_BYTES = 16 * 1024 * 1024

type RawParagraph = { elements?: { textRun?: { content?: unknown } }[] }
type RawStructural = {
  paragraph?: RawParagraph
  table?: { tableRows?: { tableCells?: { content?: RawStructural[] }[] }[] }
}

const paragraphText = (paragraph: RawParagraph | undefined): string =>
  (paragraph?.elements ?? []).map((element) =>
    typeof element.textRun?.content === 'string' ? element.textRun.content : '').join('')

/** Table cells are joined by tabs and rows by new lines, as a person copying the table would get. */
const structuralText = (content: readonly RawStructural[]): string =>
  content.map((element) => {
    if (element.paragraph) return paragraphText(element.paragraph)
    if (element.table) {
      return (element.table.tableRows ?? []).map((row) =>
        (row.tableCells ?? []).map((cell) => structuralText(cell.content ?? []).replace(/\n+$/, ''))
          .join('\t')).join('\n') + '\n'
    }
    return ''
  }).join('')

export type GoogleDocText = { documentId: string; title: string; revisionId?: string; text: string }

export const readGoogleDoc = async (
  fetchImpl: FetchLike,
  accessToken: string,
  documentId: string,
): Promise<GoogleDocText> => {
  const { body } = await requestJson(
    fetchImpl,
    'docs.documents.get',
    `${DOCS_API_BASE}/documents/${encodeURIComponent(documentId)}?`
      + new URLSearchParams({ fields: READ_FIELDS }),
    { headers: { authorization: `Bearer ${accessToken}` }, maxResponseBytes: DOCUMENT_MAX_BYTES },
  )
  const raw = body as {
    documentId?: unknown; title?: unknown; revisionId?: unknown; body?: { content?: RawStructural[] }
  }
  return {
    documentId: typeof raw.documentId === 'string' ? raw.documentId : documentId,
    title: typeof raw.title === 'string' ? raw.title : '',
    ...(typeof raw.revisionId === 'string' ? { revisionId: raw.revisionId } : {}),
    text: structuralText(raw.body?.content ?? []),
  }
}

export const googleDocUrl = (documentId: string): string =>
  `https://docs.google.com/document/d/${encodeURIComponent(documentId)}/edit`

const insertText = async (
  fetchImpl: FetchLike,
  accessToken: string,
  documentId: string,
  request: Record<string, unknown>,
): Promise<void> => {
  await requestJson(
    fetchImpl,
    'docs.documents.batchUpdate',
    `${DOCS_API_BASE}/documents/${encodeURIComponent(documentId)}:batchUpdate`,
    {
      method: 'POST',
      headers: authJson(accessToken),
      body: JSON.stringify({ requests: [{ insertText: request }] }),
      maxResponseBytes: 1024 * 1024,
    },
  )
}

/**
 * Create a document in the person's Drive, then write its text. Google has no
 * single create-with-body call; if the text write fails the empty document
 * remains, and the error says which step failed.
 */
export const createGoogleDoc = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: { title: string; text?: string },
): Promise<{ documentId: string; title: string; url: string }> => {
  const { body } = await requestJson(fetchImpl, 'docs.documents.create', `${DOCS_API_BASE}/documents`, {
    method: 'POST',
    headers: authJson(accessToken),
    body: JSON.stringify({ title: input.title }),
    maxResponseBytes: 1024 * 1024,
  })
  const documentId = (body as { documentId?: unknown }).documentId
  if (typeof documentId !== 'string') throw new Error('[comms-google] docs.documents.create returned no document')
  // A new document's body is one empty paragraph; index 1 is its start.
  if (input.text) await insertText(fetchImpl, accessToken, documentId, { location: { index: 1 }, text: input.text })
  return { documentId, title: input.title, url: googleDocUrl(documentId) }
}

/**
 * Add text after everything already in the document's body. It starts on a
 * new line, so it never runs on from the document's last sentence.
 */
export const appendGoogleDocText = async (
  fetchImpl: FetchLike,
  accessToken: string,
  input: { documentId: string; text: string },
): Promise<{ documentId: string; url: string }> => {
  await insertText(fetchImpl, accessToken, input.documentId, {
    endOfSegmentLocation: {},
    text: `\n${input.text}`,
  })
  return { documentId: input.documentId, url: googleDocUrl(input.documentId) }
}
