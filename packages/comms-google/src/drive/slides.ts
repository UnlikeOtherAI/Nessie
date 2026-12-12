import { SLIDES_API_BASE, requestJson, type FetchLike } from '../http.js'

/**
 * A Google Slides presentation's words through the Slides API, on the
 * person's own token: each slide's text boxes, tables and grouped shapes, then
 * its speaker notes. Layout, images and animation stay at Google.
 */

const TEXT = 'text(textElements(textRun/content))'
const READ_FIELDS = `presentationId,title,slides(objectId,pageElements(shape(${TEXT}),`
  + `table(tableRows(tableCells(${TEXT}))),elementGroup(children(shape(${TEXT})))),`
  + `slideProperties(notesPage(notesProperties(speakerNotesObjectId),pageElements(objectId,shape(${TEXT})))))`

const PRESENTATION_MAX_BYTES = 16 * 1024 * 1024

type RawText = { textElements?: { textRun?: { content?: unknown } }[] }
type RawElement = {
  objectId?: unknown
  shape?: { text?: RawText }
  table?: { tableRows?: { tableCells?: { text?: RawText }[] }[] }
  elementGroup?: { children?: RawElement[] }
}
type RawSlide = {
  pageElements?: RawElement[]
  slideProperties?: {
    notesPage?: { notesProperties?: { speakerNotesObjectId?: unknown }; pageElements?: RawElement[] }
  }
}

const textOf = (text: RawText | undefined): string =>
  (text?.textElements ?? []).map((element) =>
    typeof element.textRun?.content === 'string' ? element.textRun.content : '').join('').trim()

const elementText = (element: RawElement): string[] => {
  if (element.shape) return [textOf(element.shape.text)].filter(Boolean)
  if (element.table) {
    return (element.table.tableRows ?? []).map((row) =>
      (row.tableCells ?? []).map((cell) => textOf(cell.text)).join('\t')).filter((row) => row.trim())
  }
  return (element.elementGroup?.children ?? []).flatMap(elementText)
}

export type PresentationText = { presentationId: string; title: string; slideCount: number; text: string }

export const readGooglePresentation = async (
  fetchImpl: FetchLike,
  accessToken: string,
  presentationId: string,
): Promise<PresentationText> => {
  const { body } = await requestJson(
    fetchImpl,
    'slides.presentations.get',
    `${SLIDES_API_BASE}/presentations/${encodeURIComponent(presentationId)}?`
      + new URLSearchParams({ fields: READ_FIELDS }),
    { headers: { authorization: `Bearer ${accessToken}` }, maxResponseBytes: PRESENTATION_MAX_BYTES },
  )
  const raw = body as { presentationId?: unknown; title?: unknown; slides?: RawSlide[] }
  const slides = raw.slides ?? []
  const text = slides.map((slide, index) => {
    const notesPage = slide.slideProperties?.notesPage
    const notesId = notesPage?.notesProperties?.speakerNotesObjectId
    const notes = (notesPage?.pageElements ?? [])
      .filter((element) => element.objectId === notesId)
      .flatMap(elementText)
    return [
      `Slide ${index + 1}`,
      ...(slide.pageElements ?? []).flatMap(elementText),
      ...(notes.length > 0 ? [`Speaker notes: ${notes.join('\n')}`] : []),
    ].join('\n')
  }).join('\n\n')
  return {
    presentationId: typeof raw.presentationId === 'string' ? raw.presentationId : presentationId,
    title: typeof raw.title === 'string' ? raw.title : '',
    slideCount: slides.length,
    text,
  }
}
