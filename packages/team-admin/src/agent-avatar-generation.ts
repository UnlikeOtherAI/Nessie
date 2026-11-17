import { Readable } from 'node:stream'

import type { ModelConfig } from '@nessie/config'
import {
  DEFAULT_AGENT_AVATAR_STYLE,
  type AgentAvatarStyle,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  attributionFromActorContext,
  completeLedgerAttribution,
  isLedgerEndpoint,
  resolveLedgerServiceBaseUrl,
  safeFetch,
  type FileService,
  type LedgerAttribution,
  type LedgerIdentityService,
  type ModelClient,
} from '@nessie/runtime'
import { z } from 'zod'

import { randomAgentAvatarBackgroundColor } from './agent-create.js'
import {
  avatarPromptMessages,
  IMAGE_PROMPT_PREFIX,
  type AgentAvatarDetails,
} from './agent-avatar-prompt.js'

const IMAGE_MODEL = 'gpt-image-2'
// Standalone previews allow enough time for OpenAI to render a 1024x1024 image.
const IMAGE_GENERATION_TIMEOUT_MS = 120_000
/**
 * The share a portrait gets when it is drawn inside somebody else's budget: a
 * tool call in an agent run, which the worker kills at 75s (`TOOL_TIMEOUT_MS`,
 * worker/src/run/run-budget.ts). Out-living that budget buys no picture — the
 * call around it is killed first, and whatever it was doing finishes with
 * nobody left to tell. It gives up early and says why instead.
 */
export const IN_TOOL_IMAGE_TIMEOUT_MS = 45_000
/**
 * The prompt writer's budget. A one-paragraph image prompt needs a few hundred
 * tokens of text, but a reasoning model spends from the same allowance before
 * it writes any: at 500 one used all of it thinking, answered nothing, and the
 * person was told only that "the avatar prompt could not be generated". Low
 * effort plus room to finish is the fix; the finish reason in the error is how
 * the next one is diagnosed.
 */
const AVATAR_PROMPT_MAX_TOKENS = 2_000
const MAX_GENERATED_IMAGE_BYTES = 25 * 1024 * 1024
/** Ledger's own failure text, kept short enough to sit in one log line. */
const MAX_FAILURE_EXCERPT_CHARS = 400

const ImageGenerationResponseSchema = z.object({
  data: z.array(z.object({ b64_json: z.string().min(1) })).min(1),
})

type ImageRequest = (url: URL, init: RequestInit) => Promise<Response>

export type GeneratedAgentAvatar = {
  avatarAttachmentId: string
  avatarBackgroundColor: ReturnType<typeof randomAgentAvatarBackgroundColor>
  /** The style the portrait was drawn in, recorded on the agent once it is used. */
  avatarStyle: AgentAvatarStyle
}

export class AgentAvatarGenerationError extends Error {
  override readonly name = 'AgentAvatarGenerationError'

  constructor(message: string) {
    super(message)
  }
}

/**
 * Keep portraits on Ledger's OpenAI service route. Purpose routes can select
 * another provider, which would violate the portrait provider choice.
 */
type ImageEndpoint = {
  label: string
  url: URL
}

const ledgerImageEndpoint = (
  config: Pick<ModelConfig, 'apiKey' | 'baseUrl' | 'imagePurposeApiId'>,
): ImageEndpoint => {
  if (!config.apiKey?.trim() || !config.baseUrl || !isLedgerEndpoint(config.baseUrl)) {
    throw new AgentAvatarGenerationError(
      'Generating agent avatars requires a Ledger-routed model API key.',
    )
  }

  const baseUrl = resolveLedgerServiceBaseUrl(config.baseUrl, 'openai')
  if (!baseUrl) {
    throw new AgentAvatarGenerationError(
      'Generating agent avatars requires a Ledger-routed model API key.',
    )
  }

  return {
    label: 'Ledger OpenAI service image route',
    url: new URL(`${baseUrl.replace(/\/$/, '')}/images/generations`),
  }
}

/**
 * Ledger's own words about a failure, flattened to a line and stripped of
 * anything key-shaped. This text reaches an operator's log, the Designer's
 * tool output and a 503 body, so it carries the reason and never a credential.
 */
const failureExcerpt = (body: string): string => {
  const redacted = body
    .replace(/\b(?:sk-|lk_)[A-Za-z0-9_-]{6,}/g, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
  if (redacted.length <= MAX_FAILURE_EXCERPT_CHARS) return redacted || '<empty response body>'
  return `${redacted.slice(0, MAX_FAILURE_EXCERPT_CHARS)}...`
}

const parsedJson = (body: string): unknown => {
  try {
    return JSON.parse(body)
  } catch {
    return null
  }
}

/** The machine-readable code Ledger returns beside its message, when it does. */
const failureCode = (body: string): string | null => {
  const parsed = parsedJson(body)
  if (!parsed || typeof parsed !== 'object') return null
  const envelope = parsed as { code?: unknown; error?: unknown }
  const inner = (
    envelope.error && typeof envelope.error === 'object'
      ? envelope.error
      : {}
  ) as { code?: unknown; type?: unknown }
  const code = inner.code ?? inner.type ?? envelope.code
  return typeof code === 'string' && code.trim() ? code.trim() : null
}

const defaultImageRequest: ImageRequest = (url, init) =>
  safeFetch(url, init, { maxRedirects: 0 })

const requestImage = async (input: {
  config: Pick<ModelConfig, 'apiKey' | 'baseUrl' | 'imagePurposeApiId'>
  imageRequest: ImageRequest
  ledgerIdentity: LedgerIdentityService | null
  prompt: string
  timeoutMs: number
  usage: ReturnType<typeof completeLedgerAttribution>
}): Promise<Buffer> => {
  const endpoint = ledgerImageEndpoint(input.config)
  const headers = new Headers({
    Authorization: `Bearer ${input.config.apiKey!.trim()}`,
    'Content-Type': 'application/json',
  })
  if (input.ledgerIdentity) {
    const identityHeaders = await input.ledgerIdentity.requestHeaders(input.usage, {
      requireUoaIdentity: true,
    })
    for (const [name, value] of Object.entries(identityHeaders)) {
      if (value.trim()) headers.set(name, value)
    }
  }

  let response: Response
  try {
    response = await input.imageRequest(endpoint.url, {
      body: JSON.stringify({
        model: IMAGE_MODEL,
        n: 1,
        output_format: 'png',
        prompt: input.prompt,
        size: '1024x1024',
      }),
      headers,
      method: 'POST',
      signal: AbortSignal.timeout(input.timeoutMs),
    })
  } catch (error) {
    // Running out of time and never arriving are different operator problems —
    // one is a slow provider chain, the other is an address or a network — so
    // they are never reported as the same sentence. `AbortSignal.timeout`
    // rejects with a `TimeoutError`, which undici may hand back as the cause
    // of its own error rather than as the error itself.
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause : null
    const timedOut = (error instanceof Error && error.name === 'TimeoutError')
      || cause?.name === 'TimeoutError'
    if (timedOut) {
      throw new AgentAvatarGenerationError(
        `Ledger image generation timed out after ${Math.round(input.timeoutMs / 1_000)}s `
        + `on the ${endpoint.label}.`,
      )
    }
    const detail = error instanceof Error ? error.message : 'unknown error'
    throw new AgentAvatarGenerationError(
      `Ledger image generation could not reach the ${endpoint.label}: ${detail}`,
    )
  }

  // Read the body once, whatever the status: a refusal Ledger explained in it
  // is the whole diagnosis, and discarding it was what made a 400, a 403 and a
  // 503 indistinguishable in a report.
  const body = await response.text().catch(() => '')
  if (!response.ok) {
    const code = failureCode(body)
    throw new AgentAvatarGenerationError(
      `Ledger image generation failed with HTTP ${response.status} on the ${endpoint.label}`
      + `${code ? ` (code ${code})` : ''}: ${failureExcerpt(body)}`,
    )
  }

  const parsed = ImageGenerationResponseSchema.safeParse(parsedJson(body))
  const encoded = parsed.success ? parsed.data.data[0]?.b64_json : undefined
  if (!encoded) {
    throw new AgentAvatarGenerationError(
      'Ledger image generation returned an invalid image response from the '
      + `${endpoint.label}: ${failureExcerpt(body)}`,
    )
  }

  const image = Buffer.from(encoded, 'base64')
  if (image.byteLength === 0 || image.byteLength > MAX_GENERATED_IMAGE_BYTES) {
    throw new AgentAvatarGenerationError(
      `Ledger image generation returned an unusable image from the ${endpoint.label} `
      + `(${image.byteLength} bytes).`,
    )
  }
  return image
}

/**
 * Make an avatar preview through Ledger and place it in the normal attachment
 * store. The caller decides whether to publish that attachment to the agent,
 * which is what lets the edit screen show a replacement before confirmation.
 */
export const generateAgentAvatar = async (input: {
  actorContext: AuthorizedActionContext
  agent: AgentAvatarDetails
  config: Pick<ModelConfig, 'apiKey' | 'baseUrl' | 'imagePurposeApiId'>
  fileService: Pick<FileService, 'store'>
  imageRequest?: ImageRequest
  /**
   * How long the artwork itself may take. Callers that own the whole wait get
   * the default; the create seam shortens it, because there the picture is a
   * bonus inside a budget somebody else is holding.
   */
  imageTimeoutMs?: number
  // Free-text guidance the person typed for this generation.
  instructions?: string
  ledgerIdentity: LedgerIdentityService | null
  modelClient: Pick<ModelClient, 'chatResult'>
  /**
   * Where the picture is kept, when that is not the paying actor's own team:
   * a listing's stock lives in its publishing organisation, and the one-off
   * redraw of every agent is paid by the operator's team but kept in each
   * agent's own. Storage is always accounted to the team that keeps it.
   */
  storeIn?: { attribution: LedgerAttribution; organizationId: string; teamId: string }
  /**
   * The style to draw in, resolved from the settings cascade (or a one-off
   * choice the cascade allows). Distinct from `instructions`, which describe
   * THIS portrait and are forgotten after it. Absent draws the default style.
   */
  style?: AgentAvatarStyle
}): Promise<GeneratedAgentAvatar> => {
  const style = input.style ?? DEFAULT_AGENT_AVATAR_STYLE
  // The prompt generator is allowed to use the configured model client, but
  // the artwork itself must never fall back to a direct provider call.
  ledgerImageEndpoint(input.config)
  // Validate the paying team before even the prompt writer incurs a charge.
  const imageUsage = completeLedgerAttribution(
    attributionFromActorContext(input.actorContext, {
      agentId: input.agent.id,
      systemComponent: 'agent-avatar-image',
    }),
  )
  const avatarBackgroundColor = randomAgentAvatarBackgroundColor()
  const promptUsage = attributionFromActorContext(input.actorContext, {
    agentId: input.agent.id,
    systemComponent: 'agent-avatar-prompt',
  })

  let answer: Awaited<ReturnType<ModelClient['chatResult']>>
  try {
    answer = await input.modelClient.chatResult(
      avatarPromptMessages({
        agent: input.agent,
        backgroundColor: avatarBackgroundColor,
        ...(input.instructions ? { instructions: input.instructions } : {}),
        style,
      }),
      {
        maxTokens: AVATAR_PROMPT_MAX_TOKENS,
        reasoningEffort: 'low',
        temperature: 0.4,
        usage: promptUsage,
      },
    )
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'unknown error'
    throw new AgentAvatarGenerationError(`The avatar prompt could not be generated: ${detail}`)
  }
  const prompt = answer.text.trim()
  if (!prompt) {
    throw new AgentAvatarGenerationError(
      'The avatar prompt could not be generated: the model returned no text '
      + `(finish reason: ${answer.finishReason ?? 'not reported'}).`,
    )
  }

  const image = await requestImage({
    config: input.config,
    imageRequest: input.imageRequest ?? defaultImageRequest,
    ledgerIdentity: input.ledgerIdentity,
    // Preserve the product's art direction even if the prompt writer omits it.
    prompt: `${IMAGE_PROMPT_PREFIX} ${prompt}`,
    timeoutMs: input.imageTimeoutMs ?? IMAGE_GENERATION_TIMEOUT_MS,
    usage: imageUsage,
  })

  try {
    const { attachment } = await input.fileService.store({
      attribution: input.storeIn?.attribution ?? imageUsage,
      body: Readable.from(image),
      filename: 'agent-avatar.png',
      mime: 'image/png',
      organizationId: input.storeIn?.organizationId ?? input.actorContext.tenant.organizationId,
      scope: input.storeIn
        ? { teamId: input.storeIn.teamId }
        : { projectId: input.actorContext.tenant.projectId, teamId: input.actorContext.tenant.teamId },
      uploaderId: input.actorContext.actor.actorId,
    })
    return { avatarAttachmentId: attachment.id, avatarBackgroundColor, avatarStyle: style }
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'unknown error'
    throw new AgentAvatarGenerationError(`The generated avatar could not be stored: ${detail}`)
  }
}

/**
 * The generate-then-attach step every path that CREATES an agent runs.
 *
 * `POST /api/agents` generated a face and the assistant's `agent_create` tool
 * did not, so an agent made in chat was the only faceless one in the team.
 * One seam, called by both, is what keeps the two from drifting again.
 *
 * A picture is not worth failing a creation for: generation is a billed Ledger
 * call that can be unconfigured, out of credit, or simply slow, and an agent
 * with no portrait still works. Every failure therefore resolves to `undefined`
 * and is reported to `onFailure` — never thrown. Both callers log what they are
 * handed, so the reason survives outside the chat the agent was made in. The
 * explicit `POST /api/agents/:id/avatar/generate` route keeps its own loud
 * error, because there the picture IS the request.
 */
export const generateAvatarForNewAgent = async (input: {
  actorContext: AuthorizedActionContext
  agent: AgentAvatarDetails
  config: Pick<ModelConfig, 'apiKey' | 'baseUrl' | 'imagePurposeApiId'>
  /** An agent created with a chosen avatar needs no generated one. */
  existingAvatarAttachmentId?: string | null | undefined
  fileService: Pick<FileService, 'store'> | null | undefined
  imageRequest?: ImageRequest
  ledgerIdentity: LedgerIdentityService | null
  modelClient: Pick<ModelClient, 'chatResult'> | null | undefined
  onFailure?: (error: unknown) => void
  /** The style in force for this agent's team, resolved from the cascade. */
  style?: AgentAvatarStyle | null
}): Promise<GeneratedAgentAvatar | undefined> => {
  if (input.existingAvatarAttachmentId) return undefined
  if (!input.modelClient || !input.fileService) {
    input.onFailure?.(
      new AgentAvatarGenerationError('The model service is not configured.'),
    )
    return undefined
  }
  try {
    return await generateAgentAvatar({
      actorContext: input.actorContext,
      agent: input.agent,
      config: input.config,
      fileService: input.fileService,
      ...(input.imageRequest ? { imageRequest: input.imageRequest } : {}),
      // Both create paths take the tool-call share: one of them IS a tool
      // call, and the HTTP route owes its caller a response either way.
      imageTimeoutMs: IN_TOOL_IMAGE_TIMEOUT_MS,
      ledgerIdentity: input.ledgerIdentity,
      modelClient: input.modelClient,
      ...(input.style ? { style: input.style } : {}),
    })
  } catch (error) {
    input.onFailure?.(error)
    return undefined
  }
}

/**
 * The agent columns a used generated portrait writes: the picture, its tile
 * colour, the style it was drawn in, and that it was drawn (and billed) for
 * this agent. One shape, so no caller records a drawing without its style.
 */
export const generatedAvatarFields = (avatar: GeneratedAgentAvatar) => ({
  avatarAttachmentId: avatar.avatarAttachmentId,
  avatarBackgroundColor: avatar.avatarBackgroundColor,
  avatarOrigin: 'generated' as const,
  avatarStyle: avatar.avatarStyle,
})
