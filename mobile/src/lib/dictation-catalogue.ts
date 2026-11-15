import bundled from '../../../native/dictation/catalog.json'

export const DICTATION_CATALOGUE_URL = 'https://downloads.nessie.works/models/catalog/v1.json'
export type MobileModel = {
  id: string
  revision: string
  minimumMemoryBytes: number
  requiredFreeBytes: number
  files: { name: string; url: string; bytes: number; sha256: string }[]
}
const names = ['decoder.int8.onnx', 'encoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt', 'LICENSE.pdf', 'Notice.txt']
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('catalogue')
  return value as Record<string, unknown>
}
const bytes = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0 || value > 32 * 2 ** 30) throw new Error('catalogue')
  return value
}
/** Only the qualified English transducer format can be selected by this engine. */
export const mobileModel = (value: unknown): MobileModel => {
  const variant = record(value)
  if (variant.runtime !== 'sherpa-onnx' || variant.format !== 'onnx' || variant.id !== 'local-english-v1'
    || typeof variant.revision !== 'string' || !/^[a-f0-9]{40}$/u.test(variant.revision)
    || !Array.isArray(variant.files) || variant.files.length !== names.length) throw new Error('catalogue')
  const revision = variant.revision
  const seen = new Set<string>()
  const files = variant.files.map(value => {
    const file = record(value)
    if (typeof file.name !== 'string' || !names.includes(file.name) || seen.has(file.name)
      || typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(file.sha256)
      || file.url !== `https://downloads.nessie.works/models/local-english-v1/${revision}/${file.name}`) throw new Error('catalogue')
    seen.add(file.name)
    return { name: file.name, url: String(file.url), sha256: file.sha256, bytes: bytes(file.bytes) }
  })
  const minimumMemoryBytes = bytes(variant.minimumMemoryBytes)
  const requiredFreeBytes = bytes(variant.requiredFreeBytes)
  const minimumFreeBytes = files.reduce((total, file) => total + file.bytes, 512 * 2 ** 20)
  // The published minimum may go down, not below what the model itself needs.
  if (minimumMemoryBytes < 4 * 2 ** 30 || requiredFreeBytes < minimumFreeBytes) {
    throw new Error('catalogue')
  }
  return { id: 'local-english-v1', revision, minimumMemoryBytes, requiredFreeBytes, files }
}
/** Minimums name marketed memory; an "8 GB" phone reports less than 8 GiB. Shared with desktop. */
export const fitsMemory = (reported: number, minimum: number): boolean => reported >= Math.floor(minimum / 100) * 85
export const selectMobileModel = (value: unknown): MobileModel => {
  const catalogue = record(value)
  if (catalogue.schema !== 1 || !Array.isArray(catalogue.models) || catalogue.models.length > 1000) throw new Error('catalogue')
  const model = catalogue.models.map(record).find(model => model.id === catalogue.defaultModel)
  if (!model || !Array.isArray(model.languages) || model.languages.length !== 1 || model.languages[0] !== 'en') throw new Error('catalogue')
  return mobileModel(record(model.variants)['sherpa-onnx'])
}
export const bundledMobileModel = selectMobileModel(bundled)
