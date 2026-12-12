/**
 * Small, real PDFs built in the test rather than committed as binaries.
 *
 * Each page is either a line of text drawn in Helvetica (a standard font, so
 * nothing is embedded) or `null` — a page with nothing but a filled box on it,
 * which is what a scan looks like to a text extractor: no text layer. The
 * cross-reference table carries the real byte offsets, so pdf.js opens the
 * file without falling back to its repair path.
 */

/** An 8 by 8 grey JPEG, the encoding a scanner or a phone puts in a PDF. */
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdB'
  + 'RkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09P'
  + 'T09PT09PT09PT09PT0//wAARCAAIAAgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAA'
  + 'AAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKwAH//Z', 'base64')

const escapePdfText = (text: string): string => text.replace(/[\\()]/g, (character) => `\\${character}`)

export const buildPdf = (
  pages: ReadonlyArray<string | null>,
  images: Readonly<Record<number, { width: number; height: number; jpeg?: boolean }>> = {},
): Buffer => {
  const objects: string[] = []
  objects[1] = '<</Type/Catalog/Pages 2 0 R>>'
  objects[3] = '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'
  const pageRefs: string[] = []
  let next = 4
  for (const [index, text] of pages.entries()) {
    const pageNumber = next
    const contentNumber = next + 1
    next += 2
    let stream = text === null
      ? '0.5 g 72 72 468 648 re f'
      : `BT /F1 12 Tf 72 720 Td (${escapePdfText(text)}) Tj ET`
    const image = images[index]
    let imageResources = ''
    if (image) {
      const imageNumber = next++
      objects[imageNumber] = image.jpeg
        ? '<</Type/XObject/Subtype/Image/Width 8/Height 8/ColorSpace/DeviceRGB/BitsPerComponent 8'
          + `/Filter/DCTDecode/Length ${JPEG.length}>>\nstream\n${JPEG.toString('latin1')}\nendstream`
        : '<</Type/XObject/Subtype/Image/Width 1/Height 1/ColorSpace/DeviceRGB'
          + '/BitsPerComponent 8/Filter/ASCIIHexDecode/Length 7>>\nstream\n000000>\nendstream'
      imageResources = `/XObject<</Im1 ${imageNumber} 0 R>>`
      stream += `\nq ${image.width} 0 0 ${image.height} 72 72 cm /Im1 Do Q`
    }
    objects[contentNumber] = `<</Length ${Buffer.byteLength(stream, 'latin1')}>>\nstream\n${stream}\nendstream`
    objects[pageNumber] = '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]'
      + `/Resources<</Font<</F1 3 0 R>>${imageResources}>>/Contents ${contentNumber} 0 R>>`
    pageRefs.push(`${pageNumber} 0 R`)
  }
  objects[2] = `<</Type/Pages/Kids[${pageRefs.join(' ')}]/Count ${pages.length}>>`

  let body = '%PDF-1.4\n'
  const offsets: number[] = []
  for (let number = 1; number < next; number += 1) {
    offsets[number] = Buffer.byteLength(body, 'latin1')
    body += `${number} 0 obj\n${objects[number]}\nendobj\n`
  }
  const xrefAt = Buffer.byteLength(body, 'latin1')
  body += `xref\n0 ${next}\n0000000000 65535 f \n`
  for (let number = 1; number < next; number += 1) {
    body += `${String(offsets[number]).padStart(10, '0')} 00000 n \n`
  }
  body += `trailer\n<</Size ${next}/Root 1 0 R>>\nstartxref\n${xrefAt}\n%%EOF\n`
  return Buffer.from(body, 'latin1')
}
