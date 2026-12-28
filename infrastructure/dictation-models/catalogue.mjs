// Shared by the scheduled publisher and the checked-in offline snapshot generator.
import mobile from './mobile-variant.json' with { type: 'json' }
export const ORIGIN = 'https://downloads.nessie.works'
export const UPSTREAM = 'https://raw.githubusercontent.com/handy-computer/models/main/packages/models/catalog.json'
export const CATALOG_KEY = 'models/catalog/v1.json'
export const INDEX_KEY = 'models/catalog/artifact-index.json'
const segment = value => typeof value === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/u.test(value)
const version = value => /^\d+\.\d+\.\d+$/u.test(value) ? value.split('.').map(Number) : null
const compatible = value => {
  const v = version(value)
  return v && (v[0] === 0 && (v[1] < 6 || v[1] === 6 && v[2] <= 0))
}
const allowedLicense = model =>
  ['mit', 'apache-2.0', 'cc-by-4.0', 'cc0-1.0'].includes(model.license?.toLowerCase())
  || (model.id === 'parakeet-unified-en-0.6b' && model.license?.toLowerCase() === 'other')
const language = code => code.toLowerCase().split('-')[0]
const identity = code => ({ tl: 'fil', no: 'nb', iw: 'he', jw: 'jv' }[code] ?? code)
function accuracyGrade(error) {
  if (!Number.isFinite(error) || error < 0) throw Error('catalogue_measurement')
  if (error >= 30) return 'F'
  if (error >= 20) return 'D'
  const [letter, ceiling] = error < 5 ? ['A', 5] : error < 10 ? ['B', 10] : ['C', 20]
  const step = Math.cbrt(2)
  return letter + (error < ceiling / (step * step) ? '+' : error < ceiling / step ? '' : '-')
}
export function composeCatalogue(data, generatedAt = new Date().toISOString()) {
  if (data.schema !== 2 || !Array.isArray(data.models) || data.models.length > 1000) throw Error('catalogue_schema')
  const seen = new Set(), artifacts = {}
  const models = data.models.flatMap(model => {
    const engineVersion = model.minEngine ?? data.transcribeCpp
    if (model.role !== 'asr' || !allowedLicense(model)
      || /^moonshine-(?:(?:base|tiny)-(?:ar|ja|ko|uk|vi|zh)|base-es)$/u.test(model.id)
      || !compatible(engineVersion)) return []
    const file = model.files?.[model.quant]
    if (!segment(model.id) || !file || !segment(file.filename) || !file.filename.endsWith('.gguf')
      || !/^handy-computer\/[\w.-]+$/u.test(model.repository) || !/^[a-f0-9]{40}$/u.test(model.revision)
      || !/^[a-f0-9]{64}$/u.test(file.sha256) || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > 32 * 2 ** 30
      || !Array.isArray(model.languages) || !model.languages.length
      || model.languages.some(code => typeof code !== 'string' || !/^[a-z]{2,3}(?:-[A-Za-z0-9]+)*$/u.test(code))) throw Error('catalogue_model')
    if (seen.has(model.id)) throw Error('catalogue_duplicate')
    seen.add(model.id)
    const variant = { runtime: 'transcribe-cpp', engineVersion, format: 'gguf', revision: model.revision,
      minimumMemoryBytes: Math.max(8 * 2 ** 30, Math.ceil(file.size * 4 / 2 ** 30) * 2 ** 30),
      files: [{ name: 'model.gguf', bytes: file.size, sha256: file.sha256,
        url: `${ORIGIN}/models/speech/${file.sha256}/model.gguf` }] }
    artifacts[file.sha256] = { bytes: file.size, sha256: file.sha256,
      url: `https://huggingface.co/${model.repository}/resolve/${model.revision}/${file.filename}` }
    const variants = { 'transcribe-cpp': variant }
    if (model.id === 'parakeet-unified-en-0.6b') variants['sherpa-onnx'] = { ...mobile, runtime: 'sherpa-onnx', format: 'onnx' }
    const languages = [...new Set(model.languages.map(language))]
    const grades = Object.fromEntries(languages.flatMap(code => {
      const cell = data.results?.[model.id]?.accuracy?.[identity(code)]
      return cell ? [[code, accuracyGrade(cell.error)]] : []
    }))
    const factor = data.results?.[model.id]?.performance?.accelerated
    if (factor != null && (!Number.isFinite(factor) || factor <= 0)) throw Error('catalogue_measurement')
    return [{ id: model.id, license: model.license, languages, grades,
      secondsPer30s: factor ? 30 / factor : null, variants }]
  })
  if (!models.length || !models.some(model => model.variants['sherpa-onnx'])) throw Error('catalogue_default_missing')
  return { catalogue: { schema: 1, generatedAt, source: UPSTREAM, benchmarks: data.benchmarks,
    defaultModel: 'parakeet-unified-en-0.6b', models }, artifacts }
}
export async function fetchCatalogue(fetcher = fetch) {
  const response = await fetcher(UPSTREAM, { redirect: 'error', signal: AbortSignal.timeout(15000) })
  if (!response.ok || Number(response.headers.get('content-length') ?? 0) > 4 * 2 ** 20) throw Error('catalogue_fetch')
  const reader = response.body.getReader(); const chunks = []; let size = 0
  for (;;) {
    const { done, value } = await reader.read(); if (done) break
    size += value.byteLength
    if (size > 4 * 2 ** 20) { await reader.cancel(); throw Error('catalogue_size') }
    chunks.push(value)
  }
  const buffer = new Uint8Array(size); let offset = 0
  for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.byteLength }
  return composeCatalogue(JSON.parse(new TextDecoder().decode(buffer)))
}
export async function publishCatalogue(bucket, prepared) {
  const body = JSON.stringify(prepared.catalogue)
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)))]
    .map(byte => byte.toString(16).padStart(2, '0')).join('')
  const metadata = { contentType: 'application/json', cacheControl: 'public, max-age=300' }
  await bucket.put(`models/catalog/versions/${hash}.json`, body,
    { httpMetadata: { ...metadata, cacheControl: 'public, max-age=31536000, immutable' } })
  let saved = false
  for (let attempt = 0; attempt < 3 && !saved; attempt++) {
    const old = await bucket.get(INDEX_KEY)
    const index = old ? await old.json() : {}
    for (const [sha, artifact] of Object.entries(prepared.artifacts)) {
      if (index[sha] && (index[sha].sha256 !== sha || index[sha].bytes !== artifact.bytes)) throw Error('immutable_artifact_conflict')
      index[sha] ??= artifact
    }
    saved = !!await bucket.put(INDEX_KEY, JSON.stringify(index), { httpMetadata: metadata,
      onlyIf: old ? { etagMatches: old.etag } : { etagDoesNotMatch: '*' } })
  }
  if (!saved) throw Error('catalogue_publish_conflict')
  // Only advertise models after their immutable download mapping exists.
  await bucket.put(CATALOG_KEY, body, { httpMetadata: metadata })
  return { sha256: hash, models: prepared.catalogue.models.length }
}
