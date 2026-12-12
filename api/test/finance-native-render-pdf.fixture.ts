import assert from 'node:assert/strict'
import { PDFDocument, PDFName, PDFDict, PDFArray, PDFRawStream, decodePDFRawStream } from 'pdf-lib'

/** Independent inspection of real PDF streams and Unicode maps, not renderer layout helpers. */
export async function inspectPdf(bytes: Buffer) {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false })
  const pages: Array<{ text: string; baselines: number[] }> = []
  for (const page of pdf.getPages()) {
    const fonts = page.node.Resources()!.lookup(PDFName.of('Font'), PDFDict)
    const maps = new Map<string, Map<string, string>>()
    for (const [name, ref] of fonts.entries()) {
      const font = pdf.context.lookup(ref, PDFDict)
      const unicode = font.lookup(PDFName.of('ToUnicode'))
      assert.ok(unicode instanceof PDFRawStream)
      const cmap = Buffer.from(decodePDFRawStream(unicode).decode()).toString('utf8')
      const mapping = new Map<string, string>()
      for (const section of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
        for (const pair of section[1]!.matchAll(/<([a-fA-F0-9]+)>\s*<([a-fA-F0-9]+)>/g)) {
          const target = pair[2]!.match(/.{4}/g)!.map(hex => String.fromCharCode(parseInt(hex, 16))).join('')
          mapping.set(pair[1]!.toUpperCase(), target)
        }
      }
      maps.set(name.asString().slice(1), mapping)
    }
    const contents = page.node.Contents()
    const streams = contents instanceof PDFArray ? contents.asArray() : [contents!]
    let fontName = ''
    let text = ''
    const baselines: number[] = []
    for (const ref of streams) {
      const stream = pdf.context.lookup(ref)
      assert.ok(stream instanceof PDFRawStream)
      const content = Buffer.from(decodePDFRawStream(stream).decode()).toString('utf8')
      const operations = /\/([^\s]+) [\d.]+ Tf|<([a-fA-F0-9]+)> Tj|1 0 0 1 ([\d.]+) ([\d.]+) Tm/g
      for (const op of content.matchAll(operations)) {
        if (op[1]) fontName = op[1]
        if (op[2]) {
          const mapping = maps.get(fontName)!
          for (const code of op[2].match(/.{4}/g)!) text += mapping.get(code.toUpperCase()) ?? '?'
        }
        if (op[3]) {
          assert.ok(Number(op[3]) >= 40 && Number(op[3]) <= 555)
          baselines.push(Number(op[4]))
        }
      }
    }
    pages.push({ text, baselines })
  }
  return { pdf, pages, text: pages.map(page => page.text).join('') }
}
