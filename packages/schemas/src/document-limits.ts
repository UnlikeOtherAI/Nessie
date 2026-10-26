/** Per-read bounds differ from the bounded background whole-file processor. */
export const DIRECT_DOCUMENT_READ_MAX_BYTES = 20 * 1024 * 1024
export const DOCUMENT_SOURCE_MAX_BYTES = 128 * 1024 * 1024
export const DOCUMENT_MAX_CHARACTERS = 50_000_000
/** Streaming readers persist bounded sections without retaining the complete output. */
export const DOCUMENT_STREAM_MAX_CHARACTERS = 250_000_000
export const DOCUMENT_SECTION_CHARACTERS = 6_000
export const DOCUMENT_MAX_PAGES = 25_000
