import { readOfficeFormat } from './office-format-reader.js'
import type { OfficeReadOptions } from './office-text.js'

// Native parsing stays outside the long-lived worker. A malformed document
// cannot crash the queue consumer or outlive the parent's hard deadline.
process.once('message', (message: { bytes: Buffer; filename: string; mime: string; options?: OfficeReadOptions }) => {
  const options = message.options ?? {}
  void readOfficeFormat(message.bytes, message.filename, message.mime, options).then(
    text => {
      if (options.maxCharacters && text.length > options.maxCharacters) {
        throw new Error('Document text exceeds the processing limit.')
      }
      const max = options.maxCharacters ?? 500_000
      process.send?.({ text: text.slice(0, max) + (text.length > max
        ? `\n[Extraction stopped at ${max} characters; split this document to read the remainder.]` : '') },
      () => process.exit(0))
    },
    () => process.send?.({ error: 'This document could not be extracted; check its format or password.' },
      () => process.exit(1)),
  ).catch(() => process.send?.({ error: 'Document text exceeds the processing limit.' }, () => process.exit(1)))
})
