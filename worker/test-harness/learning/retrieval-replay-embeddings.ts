import { inferenceTransport, type LedgerAttribution, type ModelClient } from '@nessie/runtime'

import { readJsonObject } from './feedback-reader-observer.js'
import { validReplayVector } from './retrieval-replay-materialize.js'
import { REPLAY_EMBEDDING_BASE, REPLAY_EMBEDDING_MODEL, REPLAY_UNRELATED_QUESTION, replayHash }
  from './retrieval-replay-plan.js'

export type ReplayVectors = Map<string, number[]>
type VectorReceipt = { inputHash: string; bytes: number; status: number }
const endpoint = `${REPLAY_EMBEDDING_BASE}/embeddings`

/** Wrap the real transport. Only the currently approved, missing synthetic input can leave loopback. */
export const observeReplayEgress = () => {
  const send = inferenceTransport.fetch
  const nativeFetch = globalThis.fetch
  const requests: VectorReceipt[] = []
  let approved: string | undefined
  let dispatched = false
  const route = async (url: string, init: RequestInit, invoke: typeof send) => {
    const parsed = new URL(url)
    if (['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)) return invoke(url, { ...init, redirect: 'error' })
    if (url !== endpoint || init.method !== 'POST' || approved === undefined || dispatched) {
      throw new Error('Unexpected non-loopback request during the synthetic retrieval comparison.')
    }
    const body = readJsonObject(init.body)
    const input: unknown = Array.isArray(body.input) && body.input.length === 1 ? body.input[0] : body.input
    if (body.model !== REPLAY_EMBEDDING_MODEL || typeof input !== 'string' || replayHash(input) !== approved) {
      throw new Error('The embedding request did not match its approved synthetic input.')
    }
    dispatched = true
    const response = await invoke(url, { ...init, redirect: 'error' })
    requests.push({ inputHash: approved, bytes: Buffer.byteLength(input), status: response.status })
    if (!response.ok) throw new Error(`The approved embedding endpoint returned HTTP ${response.status}.`)
    return response
  }
  inferenceTransport.fetch = (url, init) => route(url, init, send)
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init)
    const parsed = new URL(request.url)
    if (['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)) return nativeFetch(input, { ...init, redirect: 'error' })
    return route(request.url, { method: request.method, headers: request.headers, signal: request.signal,
      body: await request.text() }, (url, options) => nativeFetch(url, options))
  }
  return {
    requests,
    allowOne: async <T>(text: string, run: () => Promise<T>) => {
      if (approved !== undefined) throw new Error('Synthetic embedding calls must run sequentially.')
      approved = replayHash(text)
      dispatched = false
      try {
        const result = await run()
        if (!dispatched) throw new Error('An uncached synthetic vector has no provider dispatch.')
        return result
      } finally { approved = undefined }
    },
    close: () => { inferenceTransport.fetch = send; globalThis.fetch = nativeFetch },
  }
}

type SyntheticEmbeddingInputs = { task: { prompt: string }; searches: readonly { query: string }[];
  thoughts: readonly { content: string }[]; reusableVectors: ReadonlyMap<string, number[]> }

export const fillReplayVectors = async (materials: readonly SyntheticEmbeddingInputs[], client: ModelClient,
  usage: LedgerAttribution, egress: ReturnType<typeof observeReplayEgress>) => {
  if (client.embeddingModel !== REPLAY_EMBEDDING_MODEL) throw new Error('The registered Jina embedding model is unavailable.')
  const inputs = new Map<string, string>()
  const vectors: ReplayVectors = new Map()
  const add = (value: string) => { inputs.set(replayHash(value), value) }
  add(REPLAY_UNRELATED_QUESTION)
  for (const material of materials) {
    add(material.task.prompt)
    for (const query of material.searches) add(query.query.trim())
    for (const thought of material.thoughts) add(thought.content)
    for (const [hash, vector] of material.reusableVectors) {
      if (vectors.has(hash) && JSON.stringify(vectors.get(hash)) !== JSON.stringify(vector)) {
        throw new Error('Two stored vectors conflict for the same frozen body.')
      }
      vectors.set(hash, vector)
    }
  }
  const reused = [...vectors.keys()]
  const missing = [...inputs].filter(([hash]) => !vectors.has(hash))
  for (const [hash, text] of missing) {
    const vector = await egress.allowOne(text, () => client.embed(text, { usage }))
    if (!validReplayVector(vector)) throw new Error('Jina returned an invalid synthetic vector.')
    vectors.set(hash, vector)
  }
  if (egress.requests.length !== missing.length
    || egress.requests.some((row, index) => row.inputHash !== missing[index]?.[0])) {
    throw new Error('The embedding dispatches did not equal the ordered missing-vector set.')
  }
  return { vectors, reused, requested: egress.requests, usage: client.usage.getUsage() }
}

/** Keep runtime hybrid retrieval and its thresholds intact. New queries stay local and visible as missing evidence. */
export const useReplayVectors = (client: ModelClient, vectors: ReadonlyMap<string, number[]>) => {
  if (client.embeddingModel !== REPLAY_EMBEDDING_MODEL) throw new Error('Hybrid replay must keep the registered model label.')
  const misses = new Set<string>()
  const embed = async (text: string): Promise<number[]> => {
    const key = replayHash(text)
    const vector = vectors.get(key)
    if (vector) return [...vector]
    misses.add(key)
    throw new Error('The replay has no authorized vector for this query.')
  }
  const previous = { embed: client.embed, embedMany: client.embedMany }
  client.embed = embed
  client.embedMany = (items) => Promise.all(items.map(embed))
  return { misses, close: () => { client.embed = previous.embed; client.embedMany = previous.embedMany } }
}
