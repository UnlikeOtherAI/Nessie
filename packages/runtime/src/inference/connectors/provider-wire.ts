import { createHash } from 'node:crypto'
import type { ProviderInvocationRequest } from '../types.js'

export type ProviderWireReceipt = {
  version: 1
  requestId: string
  protocol: 'openai_chat' | 'messages' | 'responses'
  payloadHash: string
  payloadBytes: number
  messageOrderHash: string
  toolSchemaHash: string
  systemHash: string
  cacheHintsHash: string
  messageCount: number
  toolCount: number
}
const hash = (value: unknown): string => createHash('sha256')
  .update(typeof value === 'string' ? value : JSON.stringify(value) ?? 'null', 'utf8').digest('hex')

/** Called on the final dialect-adjusted body immediately before transport. Never stores payload bytes. */
export const serializeProviderWire = (request: ProviderInvocationRequest,
  body: Record<string, unknown>, protocol: ProviderWireReceipt['protocol']): string => {
  const serialized = JSON.stringify(body)
  const messages = Array.isArray(body.messages) ? body.messages : Array.isArray(body.input) ? body.input : []
  const tools = Array.isArray(body.tools) ? body.tools : []
  const leading = []
  for (const message of messages) {
    if (!message || typeof message !== 'object' || !('role' in message) || message.role !== 'system') break
    leading.push(message)
  }
  const cacheControls: unknown[] = []
  const visit = (value: unknown): void => {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) { for (const item of value) visit(item); return }
    for (const [key, item] of Object.entries(value)) {
      if (key === 'cache_control' || key === 'prompt_cache_key') cacheControls.push(item)
      else visit(item)
    }
  }
  visit(body)
  const receipt: ProviderWireReceipt = { version: 1, requestId: request.requestId, protocol,
    payloadHash: hash(serialized), payloadBytes: Buffer.byteLength(serialized, 'utf8'),
    messageOrderHash: hash(messages), toolSchemaHash: hash(tools),
    systemHash: hash(body.system ?? body.instructions ?? leading), cacheHintsHash: hash(cacheControls),
    messageCount: messages.length, toolCount: tools.length }
  request.metadata = { ...request.metadata, providerWire: receipt }
  return serialized
}
