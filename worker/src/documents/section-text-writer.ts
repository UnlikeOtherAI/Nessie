import { DOCUMENT_MAX_CHARACTERS, DOCUMENT_SECTION_CHARACTERS } from '@nessie/schemas'

type Section = { text: string; index: number; start: number; end: number }

/** Stable Unicode sections across arbitrary row/stream chunks, with one bounded in-flight batch. */
export const createSectionTextWriter = (
  skip: number, emit: (sections: Section[]) => Promise<void>, maxCharacters = DOCUMENT_MAX_CHARACTERS,
) => {
  let content = ''
  let length = 0
  let offset = 0
  let index = 0
  let batch: Section[] = []
  let first = true
  const flush = async (): Promise<void> => {
    if (batch.length) { const ready = batch; batch = []; await emit(ready) }
  }
  const section = async (): Promise<void> => {
    if (index >= skip) batch.push({ text: content, index, start: offset, end: offset + length })
    index++
    offset += length
    content = ''
    length = 0
    if (batch.length === 20 || first && batch.length) { first = false; await flush() }
  }
  return {
    async write(text: string): Promise<void> {
      for (const character of text) {
        content += character
        length++
        if (offset + length > maxCharacters) throw new Error('Document text exceeds the processing limit.')
        if (length === DOCUMENT_SECTION_CHARACTERS) await section()
      }
    },
    async finish(): Promise<void> { if (content && (index > 0 || content.trim())) await section(); await flush() },
  }
}
