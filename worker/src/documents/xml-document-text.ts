import { SaxesParser } from 'saxes'
import { Open } from 'unzipper'

/** OpenDocument slides and HWPX keep their readable content in bounded XML parts. */
export const extractXmlDocument = async (
  bytes: Buffer, format: 'odp' | 'hwpx', maxCharacters = 500_000,
): Promise<string> => {
  const archive = await Open.buffer(bytes)
  if (archive.files.length > 10_000
    || archive.files.reduce((sum, file) => sum + file.uncompressedSize, 0) > 100 * 1024 * 1024) {
    throw new Error('Document archive exceeds the extraction limit.')
  }
  const selected = archive.files.filter(file => format === 'odp'
    ? file.path === 'content.xml' : /^Contents\/section\d+\.xml$/.test(file.path))
    .sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true }))
  if (selected.length === 0 || new Set(selected.map(file => file.path)).size !== selected.length) {
    throw new Error('Document has missing or duplicate content parts.')
  }
  const output: string[] = []
  let characters = 0
  for (const file of selected) {
    if (file.uncompressedSize > 16 * 1024 * 1024
      || file.uncompressedSize > Math.max(file.compressedSize, 1) * 100) {
      throw new Error('Document XML exceeds the extraction limit.')
    }
    const parser = new SaxesParser({ xmlns: true })
    let depth = 0
    let bodyDepth: number | null = null
    let textDepth: number | null = null
    let size = 0
    parser.on('doctype', () => { throw new Error('Document XML must not contain a DOCTYPE.') })
    parser.on('opentag', tag => {
      depth++
      if (tag.local === 'body' && tag.uri === 'urn:oasis:names:tc:opendocument:xmlns:office:1.0') bodyDepth = depth
      const isText = format === 'odp'
        ? bodyDepth !== null && ['p', 'h'].includes(tag.local)
          && tag.uri === 'urn:oasis:names:tc:opendocument:xmlns:text:1.0'
        : tag.local === 't' && tag.uri === 'http://www.hancom.co.kr/hwpml/2011/paragraph'
      if (isText && textDepth === null) textDepth = depth
      if (textDepth !== null && format === 'odp') {
        if (tag.local === 's') {
          const count = Object.values(tag.attributes).find(attribute => attribute.local === 'c')?.value ?? '1'
          const spaces = Number(count)
          if (!Number.isInteger(spaces) || spaces < 1 || spaces > 1_000) throw new Error('Invalid document whitespace.')
          output.push(' '.repeat(spaces))
        }
        if (tag.local === 'tab') output.push('\t')
        if (tag.local === 'line-break') output.push('\n')
      }
    })
    parser.on('text', text => {
      if (textDepth === null) return
      characters += text.length
      if (characters > maxCharacters) throw new Error('Document XML text exceeds the processing limit.')
      output.push(text)
    })
    parser.on('closetag', tag => {
      if (depth === textDepth) { output.push('\n'); textDepth = null }
      if (depth === bodyDepth) bodyDepth = null
      if (format === 'odp' && tag.local === 'page') output.push('\n')
      depth--
    })
    const stream = file.stream()
    const decoder = new TextDecoder('utf-8', { fatal: true })
    try {
      for await (const chunk of stream) {
        const part = chunk as Buffer
        size += part.length
        if (size > 16 * 1024 * 1024) throw new Error('Document XML exceeds the extraction limit.')
        parser.write(decoder.decode(part, { stream: true }))
      }
      parser.write(decoder.decode()).close()
    } finally {
      stream.destroy()
    }
  }
  return output.join('').trim()
}
