import { z } from 'zod'

import { VoiceCallEndingSchema, VoiceUsageSnapshotSchema } from './voice.js'

/**
 * Authenticated app-to-Nessie WebSocket protocol during a direct-audio voice call
 * (`/api/v1/messaging/voice/sessions/:sessionId/stream`).
 *
 * Carries numbered, acknowledged transcript batches, GPT-Live client delegation
 * requests/results, Gemini tool calls/results, usage snapshots, and clean call
 * completion. All client frames use `.strict()` so raw audio fields cannot be
 * sent over this socket.
 */

export const VoiceTranscriptFragmentSchema = z
  .object({
    speaker: z.enum(['user', 'assistant']),
    text: z.string().min(1).max(4_000),
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().nonnegative(),
  })
  .strict()
export type VoiceTranscriptFragment = z.infer<typeof VoiceTranscriptFragmentSchema>

export const VoiceStreamClientFrameSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('transcript.batch'),
    batchNumber: z.number().int().positive(),
    lines: z.array(VoiceTranscriptFragmentSchema).max(100),
    final: z.boolean().optional(),
    durationMs: z.number().int().nonnegative().optional(),
    endedFor: VoiceCallEndingSchema.optional(),
  }).strict(),
  z.object({
    type: z.literal('delegation.request'),
    delegationId: z.string().min(1).max(200),
    offsetMs: z.number().int().nonnegative().optional(),
  }).strict(),
  z.object({
    type: z.literal('tool.request'),
    providerCallId: z.string().min(1).max(200),
    name: z.string().min(1).max(80),
    args: z.record(z.string(), z.unknown()).default({}),
  }).strict(),
  z.object({
    type: z.literal('usage.report'),
    sequence: z.number().int().nonnegative(),
    ledgerSessionId: z.string().min(1).optional(),
    model: z.string().min(1).optional(),
    seconds: z.number().nonnegative().optional(),
    standbySeconds: z.number().nonnegative().optional(),
    usage: VoiceUsageSnapshotSchema.nullable().optional(),
    complete: z.boolean().optional(),
    confirmed: z.boolean().optional(),
  }).strict(),
  z.object({
    type: z.literal('call.end'),
    durationMs: z.number().int().nonnegative(),
  }).strict(),
  z.object({
    type: z.literal('ping'),
  }).strict(),
])
export type VoiceStreamClientFrame = z.infer<typeof VoiceStreamClientFrameSchema>

export const VoiceStreamServerFrameSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('ready'),
    voiceSessionId: z.string().uuid(),
    lastTranscriptBatch: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal('transcript.ack'),
    batchNumber: z.number().int().positive(),
    complete: z.boolean(),
    partial: z.boolean(),
    messageId: z.string().uuid().nullable().optional(),
  }),
  z.object({
    type: z.literal('delegation.status'),
    delegationId: z.string().min(1),
    status: z.enum(['working', 'failed']),
    detail: z.string().optional(),
  }),
  z.object({
    type: z.literal('delegation.result'),
    delegationId: z.string().min(1),
    content: z.string(),
  }),
  z.object({
    type: z.literal('tool.result'),
    providerCallId: z.string().min(1),
    name: z.string().min(1),
    result: z.record(z.string(), z.unknown()),
    replayed: z.boolean(),
    catalog: z.object({
      revision: z.string(),
      sequence: z.number().int().nonnegative(),
      functionDeclarations: z.array(z.record(z.string(), z.unknown())),
    }).optional(),
  }),
  z.object({
    type: z.literal('assistant.reply'),
    text: z.string(),
  }),
  z.object({
    type: z.literal('chat.updated'),
    threadId: z.string().uuid(),
  }),
  z.object({
    type: z.literal('usage.ack'),
    acceptedSequence: z.number().int().nonnegative(),
    complete: z.boolean(),
  }),
  z.object({
    type: z.literal('error'),
    code: z.string().min(1),
    message: z.string().min(1),
  }),
  z.object({
    type: z.literal('pong'),
  }),
])
export type VoiceStreamServerFrame = z.infer<typeof VoiceStreamServerFrameSchema>
