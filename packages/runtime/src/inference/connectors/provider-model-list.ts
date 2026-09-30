import { z } from 'zod'
import { SubscriptionModelOptionSchema, type SubscriptionModelOption } from '@nessie/schemas'
import { safeFetch } from '../../url-safety.js'
import { providerHttpError } from './connector-invocations.js'

const ModelListSchema = z.object({
  data: z.array(z.object({
    id: z.string().trim().min(1).max(200),
    display_name: z.string().min(1).max(200).optional(),
    description: z.string().max(1000).optional(),
    context_length: z.number().int().positive().max(10_000_000).optional(),
    max_input_tokens: z.number().int().positive().max(10_000_000).optional(),
    max_output_tokens: z.number().int().positive().max(10_000_000).optional(),
  })).max(2000),
})

// Codex account metadata is native, rather than OpenAI's public API shape.
const CodexModelListSchema = z.object({ models: z.array(z.object({
  slug: z.string().trim().min(1).max(200),
  display_name: z.string().min(1).max(200).optional(),
  description: z.string().max(1000).nullable().optional(),
  visibility: z.enum(['list', 'hide', 'none']),
  context_window: z.number().int().positive().max(10_000_000).nullable().optional(),
})).max(2000) })

export const parseCodexModelList = (body: unknown): SubscriptionModelOption[] => {
  const parsed = CodexModelListSchema.safeParse(body)
  if (!parsed.success) throw new Error('Model metadata response is malformed')
  return parseProviderModelList({ data: parsed.data.models.filter((row) => row.visibility === 'list').map((row) => ({
    id: row.slug, display_name: row.display_name,
    ...(row.description ? { description: row.description } : {}),
    ...(row.context_window ? { context_length: row.context_window } : {}),
  })) })
}

export const parseProviderModelList = (body: unknown): SubscriptionModelOption[] => {
  const parsed = ModelListSchema.safeParse(body)
  if (!parsed.success) throw new Error('Model metadata response is malformed')
  const models = new Map<string, SubscriptionModelOption>()
  for (const row of parsed.data.data) {
    const context = row.context_length ?? row.max_input_tokens
    models.set(row.id, SubscriptionModelOptionSchema.parse({
      availability: 'listed',
      displayName: row.display_name ?? row.id,
      model: row.id,
      ...(row.description ? { description: row.description } : {}),
      ...(context ? { contextWindowTokens: context } : {}),
      ...(row.max_output_tokens ? { maxOutputTokens: row.max_output_tokens } : {}),
    }))
  }
  return [...models.values()]
}

/** No redirects or caller-controlled targets; callers supply adapter constants. */
export const fetchProviderModelList = async (input: {
  url: string
  headers: Record<string, string>
  provider: string
  format?: 'codex'
}): Promise<SubscriptionModelOption[]> => {
  let response: Response
  try {
    response = await safeFetch(input.url, {
      headers: { Accept: 'application/json', ...input.headers },
      method: 'GET', signal: AbortSignal.timeout(10_000),
    }, { credentialsPresent: true, maxRedirects: 0 })
  } catch {
    throw new Error('Model metadata is temporarily unavailable')
  }
  if (response.status >= 300 && response.status < 400) {
    throw new Error('Model metadata is temporarily unavailable')
  }
  // Bound the decoded stream, not Content-Length, which is optional/untrusted.
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Model metadata response is malformed')
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > 1_048_576) throw new Error('Model metadata response is too large')
      chunks.push(value)
    }
    const text = Buffer.concat(chunks).toString('utf8')
    if (!response.ok) {
      throw await providerHttpError({ operation: 'model metadata', provider: input.provider,
        response: new Response(text, { status: response.status }) })
    }
    let body: unknown
    try { body = JSON.parse(text) as unknown } catch {
      throw new Error('Model metadata response is malformed')
    }
    return input.format === 'codex' ? parseCodexModelList(body) : parseProviderModelList(body)
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}
