import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'

/**
 * Embeddings for the benchmark, computed once and kept in a file outside the
 * checkout, so every engine run and every re-score reads the same vectors and
 * makes no model call. The memory service's runner reads the same file.
 *
 * A vector is keyed by the text and by how it was embedded (`tag`): Nessie
 * embeds memories and questions the same way, while the memory service asks
 * Jina for a passage vector and a query vector.
 */

export type EmbeddingTag = 'none' | 'retrieval.passage' | 'retrieval.query'

export const embeddingKey = (tag: EmbeddingTag, text: string): string =>
  createHash('sha256').update(`${tag}\n${text}`).digest('hex')

export type EmbeddingSource = {
  /** Names the model, e.g. `jina-embeddings-v3` or `ollama:<model>`. */
  model: string
  /** Whether the model has separate passage and query modes. */
  asymmetric: boolean
  embed: (texts: string[], tag: EmbeddingTag) => Promise<number[][]>
}

const post = async (url: string, body: unknown, headers: Record<string, string> = {}): Promise<unknown> => {
  for (let attempt = 1; ; attempt += 1) {
    let response: Response | undefined
    try {
      response = await fetch(url, { method: 'POST', redirect: 'error', body: JSON.stringify(body),
        headers: { 'content-type': 'application/json', ...headers }, signal: AbortSignal.timeout(180_000) })
    } catch (error) {
      if (attempt >= 5) throw error
    }
    if (response) {
      if (response.ok) return response.json()
      await response.body?.cancel()
      if (attempt >= 5 || (response.status < 500 && response.status !== 429)) {
        throw new Error(`Embedding request failed with HTTP ${response.status}`)
      }
    }
    await new Promise(done => setTimeout(done, attempt * 2000))
  }
}

/** A local Ollama model: one mode for both sides. */
export const ollamaSource = (baseUrl: string, model: string): EmbeddingSource => ({
  model: `ollama:${model}`, asymmetric: false,
  embed: async (texts) => {
    const body = await post(`${baseUrl.replace(/\/$/u, '')}/api/embed`, { model, input: texts, truncate: true })
    return (body as { embeddings: number[][] }).embeddings
  },
})

/** Jina, as production calls it: no task from Nessie, a retrieval task from the memory service. */
export const jinaSource = (apiKey: string, gateway: 'jina' | 'ledger' = 'jina'): EmbeddingSource => ({
  model: 'jina-embeddings-v3', asymmetric: true,
  embed: async (texts, tag) => {
    const url = gateway === 'ledger' ? 'https://ledger.unlikeotherai.com/v1/jina/embeddings' : 'https://api.jina.ai/v1/embeddings'
    const body = await post(url, { model: 'jina-embeddings-v3', input: texts,
      dimensions: EMBEDDING_DIMENSIONS, ...(tag === 'none' ? {} : { task: tag }) }, { authorization: `Bearer ${apiKey}` })
    const rows = (body as { data: Array<{ index: number; embedding: number[] }> }).data
    if (!Array.isArray(rows) || rows.length !== texts.length) throw new Error('Incomplete Jina embedding batch.')
    const ordered = rows.sort((a, b) => a.index - b.index)
    if (ordered.some((row, index) => row.index !== index)) throw new Error('Invalid Jina embedding indexes.')
    return ordered.map(row => row.embedding)
  },
})

const encode = (vector: readonly number[]): string =>
  Buffer.from(new Float32Array(vector).buffer).toString('base64')
const decode = (value: string): Float32Array => {
  const bytes = Buffer.from(value, 'base64')
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
}

export class EmbeddingCache {
  private readonly vectors = new Map<string, Float32Array>()

  /**
   * `asymmetric` says whether the cached model has passage and query modes;
   * `source` is absent when a run only reads what an earlier one embedded.
   */
  constructor(readonly path: string, readonly asymmetric: boolean, readonly source: EmbeddingSource | null) {
    mkdirSync(dirname(path), { recursive: true })
    if (!existsSync(path)) return
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      if (!line) continue
      const row = JSON.parse(line) as { k: string; v: string }
      this.vectors.set(row.k, decode(row.v))
    }
  }

  /** The mode a text is embedded in: only the memory service asks for a retrieval task. */
  tagFor(engine: 'thoughts' | 'remember', side: 'passage' | 'query'): EmbeddingTag {
    return engine === 'remember' && this.asymmetric ? `retrieval.${side}` : 'none'
  }

  get(tag: EmbeddingTag, text: string): Float32Array {
    const vector = this.vectors.get(embeddingKey(tag, text))
    if (!vector) throw new Error(`No cached ${tag} embedding for: ${text.slice(0, 60)}`)
    return vector
  }

  missing(tag: EmbeddingTag, texts: readonly string[]): string[] {
    return [...new Set(texts)].filter(text => !this.vectors.has(embeddingKey(tag, text)))
  }

  /** Embeds what is missing, in batches, appending as it goes so an interrupted run resumes. */
  async ensure(tag: EmbeddingTag, texts: readonly string[], batchSize = 64,
    progress: (done: number, total: number) => void = () => undefined): Promise<void> {
    const missing = this.missing(tag, texts)
    if (missing.length === 0) return
    if (!this.source) throw new Error(`${missing.length} ${tag} embeddings are missing and no model is configured.`)
    for (let start = 0; start < missing.length; start += batchSize) {
      const batch = missing.slice(start, start + batchSize)
      const vectors = await this.source.embed(batch, tag)
      if (vectors.length !== batch.length || vectors.some(vector =>
        vector.length !== EMBEDDING_DIMENSIONS || !vector.every(Number.isFinite))) {
        throw new Error(`The embedding model returned ${vectors.length} vectors of width ${vectors[0]?.length}.`)
      }
      const lines = batch.map((text, index) => {
        const key = embeddingKey(tag, text)
        this.vectors.set(key, new Float32Array(vectors[index]!))
        return JSON.stringify({ k: key, v: encode(vectors[index]!) })
      })
      appendFileSync(this.path, `${lines.join('\n')}\n`)
      progress(Math.min(start + batchSize, missing.length), missing.length)
    }
  }
}

export const cosine = (left: ArrayLike<number>, right: ArrayLike<number>): number => {
  let dot = 0
  let a = 0
  let b = 0
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index]! * right[index]!
    a += left[index]! * left[index]!
    b += right[index]! * right[index]!
  }
  return a === 0 || b === 0 ? 0 : dot / Math.sqrt(a * b)
}

export const vectorLiteral = (vector: ArrayLike<number>): string => `[${Array.from(vector).join(',')}]`
