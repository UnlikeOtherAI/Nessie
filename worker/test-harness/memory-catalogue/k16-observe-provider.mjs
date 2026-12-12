import { appendFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'

const chat = 'http://127.0.0.1:18080/v1/chat/completions'
const jina = 'https://ledger.unlikeotherai.com/v1/jina/embeddings'
const file = process.env.K16_WIRE_PATH
if (!file) throw new Error('K16 requires an explicit wire receipt path')
const nativeFetch = globalThis.fetch
const record = value => appendFileSync(file, JSON.stringify({ time: new Date().toISOString(), ...value }) + '\n')

const observe = async (input, init, send) => {
  const request = new Request(input, init)
  if (request.url !== chat && request.url !== jina) {
    const url = new URL(request.url)
    if (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return send(input, init)
    record({ refused: url.origin + url.pathname })
    throw new Error('Unexpected network route during the K16 fixture')
  }
  if (request.method !== 'POST' || !existsSync(file + '.armed')) {
    record({ refused: request.url })
    throw new Error('No K16 fixture owns this request')
  }
  const raw = await request.clone().text()
  const body = JSON.parse(raw)
  const kind = request.url === chat ? 'chat' : 'embedding'
  if (kind === 'chat' && body.model !== process.env.NESSIE_MODEL_NAME) {
    record({ refused: 'model route mismatch' })
    throw new Error('Unexpected configured model')
  }
  const started = new Date().toISOString()
  const hash = createHash('sha256').update(raw).digest('hex')
  try {
    const response = await send(input, { ...init, redirect: 'error' })
    record({ kind, status: response.status, started, hash, model: body.model,
      ...(kind === 'chat' ? { request: body } : { requestBytes: Buffer.byteLength(raw) }) })
    return response
  } catch (error) {
    record({ kind, status: 599, started, hash, model: body.model,
      ...(kind === 'chat' ? { request: body } : { requestBytes: Buffer.byteLength(raw) }) })
    throw error
  }
}

const transportFile = process.env.K16_TRANSPORT_MODULE
if (!transportFile) throw new Error('K16 requires the shared runtime transport module')
const { inferenceTransport } = await import(pathToFileURL(transportFile).href)
const nativeInferenceFetch = inferenceTransport.fetch.bind(inferenceTransport)
inferenceTransport.fetch = (input, init) => observe(input, init, nativeInferenceFetch)
globalThis.fetch = (input, init) => observe(input, init, nativeFetch)
