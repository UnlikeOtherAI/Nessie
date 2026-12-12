import type { Prisma } from '@prisma/client'

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null

const asString = (value: unknown): string | null =>
  typeof value === 'string' ? value : null

const asDate = (value: unknown): Date | null => {
  if (value instanceof Date) return value
  if (typeof value === 'string') {
    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? null : parsed
  }
  return null
}

export type WhatsAppConnectionData = {
  businessId: string
  phoneId: string
  tokenCiphertext: string | null
  subscribedAt: Date | null
  setupClaimId: string | null
  setupRetryAt: Date | null
}

export const parseWhatsAppConnection = (
  value: Prisma.JsonValue | null | undefined,
): WhatsAppConnectionData | null => {
  const obj = asRecord(value)
  if (!obj) return null
  const businessId = asString(obj.businessId)
  const phoneId = asString(obj.phoneId)
  if (!businessId || !phoneId) return null
  return {
    businessId,
    phoneId,
    tokenCiphertext: asString(obj.tokenCiphertext),
    subscribedAt: asDate(obj.subscribedAt),
    setupClaimId: asString(obj.setupClaimId),
    setupRetryAt: asDate(obj.setupRetryAt),
  }
}

export const serializeWhatsAppConnection = (
  data: WhatsAppConnectionData,
): Prisma.InputJsonValue => ({
  businessId: data.businessId,
  phoneId: data.phoneId,
  tokenCiphertext: data.tokenCiphertext,
  subscribedAt: data.subscribedAt ? data.subscribedAt.toISOString() : null,
  setupClaimId: data.setupClaimId,
  setupRetryAt: data.setupRetryAt ? data.setupRetryAt.toISOString() : null,
})

export type PhoneVoiceBindingData = {
  id: string
  agentId: string
  revision: number
  inboundEnabled: boolean
  outboundEnabled: boolean
  transferNumber: string | null
  providerVerifiedAt: Date
  createdAt: Date
  updatedAt: Date
}

export const parsePhoneVoiceBinding = (
  value: Prisma.JsonValue | null | undefined,
): PhoneVoiceBindingData | null => {
  const obj = asRecord(value)
  if (!obj) return null
  const agentId = asString(obj.agentId)
  if (!agentId) return null
  return {
    id: asString(obj.id) ?? '',
    agentId,
    revision: typeof obj.revision === 'number' ? obj.revision : 0,
    inboundEnabled: Boolean(obj.inboundEnabled),
    outboundEnabled: Boolean(obj.outboundEnabled),
    transferNumber: asString(obj.transferNumber),
    providerVerifiedAt: asDate(obj.providerVerifiedAt) ?? new Date(0),
    createdAt: asDate(obj.createdAt) ?? new Date(0),
    updatedAt: asDate(obj.updatedAt) ?? new Date(0),
  }
}

export const serializePhoneVoiceBinding = (
  data: PhoneVoiceBindingData,
): Prisma.InputJsonValue => ({
  id: data.id,
  agentId: data.agentId,
  revision: data.revision,
  inboundEnabled: data.inboundEnabled,
  outboundEnabled: data.outboundEnabled,
  transferNumber: data.transferNumber,
  providerVerifiedAt: data.providerVerifiedAt.toISOString(),
  createdAt: data.createdAt.toISOString(),
  updatedAt: data.updatedAt.toISOString(),
})

export type AgentAuthMailboxEntry = {
  id: string
  teamId: string
  source: 'gmail' | 'imap_smtp' | 'microsoft'
  mailboxConnectionId: string | null
  commsConnectionId: string | null
  ownerUserId: string | null
  sourceRevision: number
  providerAccountId: string | null
  createdAt: string
}

export const parseAgentAuthMailboxes = (
  value: Prisma.JsonValue | null | undefined,
): AgentAuthMailboxEntry[] => {
  if (!Array.isArray(value)) return []
  const result: AgentAuthMailboxEntry[] = []
  for (const raw of value) {
    const obj = asRecord(raw)
    if (!obj) continue
    const source = obj.source
    if (source !== 'gmail' && source !== 'imap_smtp' && source !== 'microsoft') continue
    const teamId = asString(obj.teamId)
    if (!teamId) continue
    result.push({
      id: asString(obj.id) ?? '',
      teamId,
      source,
      mailboxConnectionId: asString(obj.mailboxConnectionId),
      commsConnectionId: asString(obj.commsConnectionId),
      ownerUserId: asString(obj.ownerUserId),
      sourceRevision: typeof obj.sourceRevision === 'number' ? obj.sourceRevision : 0,
      providerAccountId: asString(obj.providerAccountId),
      createdAt: asString(obj.createdAt) ?? new Date(0).toISOString(),
    })
  }
  return result
}

export type OutreachRenderingEntry = {
  language: string
  subject: string | null
  body: string
  translatedFromRevision: number
  variantId: string | null
  createdAt: Date
}

export const parseOutreachRenderings = (
  value: Prisma.JsonValue | null | undefined,
): OutreachRenderingEntry[] => {
  if (!Array.isArray(value)) return []
  const result: OutreachRenderingEntry[] = []
  for (const raw of value) {
    const obj = asRecord(raw)
    if (!obj) continue
    const language = asString(obj.language)
    const body = asString(obj.body)
    if (!language || body === null) continue
    result.push({
      language,
      subject: asString(obj.subject),
      body,
      translatedFromRevision: typeof obj.translatedFromRevision === 'number' ? obj.translatedFromRevision : 0,
      variantId: asString(obj.variantId),
      createdAt: asDate(obj.createdAt) ?? new Date(0),
    })
  }
  return result
}

export const serializeOutreachRenderings = (
  entries: readonly OutreachRenderingEntry[],
): Prisma.InputJsonValue =>
  entries.map((entry) => ({
    language: entry.language,
    subject: entry.subject,
    body: entry.body,
    translatedFromRevision: entry.translatedFromRevision,
    variantId: entry.variantId,
    createdAt: entry.createdAt.toISOString(),
  }))

export type VoiceToolCallEntry = {
  id: string
  providerCallId: string
  toolName: string
  argumentsHash: string
  result: Prisma.JsonValue | null
  createdAt: string
}

export const parseVoiceToolCalls = (
  value: Prisma.JsonValue | null | undefined,
): VoiceToolCallEntry[] => {
  if (!Array.isArray(value)) return []
  const result: VoiceToolCallEntry[] = []
  for (const raw of value) {
    const obj = asRecord(raw)
    if (!obj) continue
    const providerCallId = asString(obj.providerCallId)
    const toolName = asString(obj.toolName)
    const argumentsHash = asString(obj.argumentsHash)
    if (!providerCallId || !toolName || !argumentsHash) continue
    result.push({
      id: asString(obj.id) ?? '',
      providerCallId,
      toolName,
      argumentsHash,
      result: (obj.result ?? null) as Prisma.JsonValue | null,
      createdAt: asString(obj.createdAt) ?? new Date(0).toISOString(),
    })
  }
  return result
}

export type AgentTodoStepEntry = {
  id: string
  sequence: number
  key: string
  title: string
  instructions: string
  status: 'pending' | 'in_progress' | 'completed' | 'failed' | 'skipped'
  note: string | null
  progress: Prisma.JsonValue | null
  updatedByActorType: 'user' | 'agent' | null
  updatedByActorId: string | null
  completedAt: Date | null
}

export const parseAgentTodoSteps = (
  value: Prisma.JsonValue | null | undefined,
): AgentTodoStepEntry[] => {
  if (!Array.isArray(value)) return []
  const result: AgentTodoStepEntry[] = []
  for (const raw of value) {
    const obj = asRecord(raw)
    if (!obj) continue
    const id = asString(obj.id)
    const key = asString(obj.key)
    const title = asString(obj.title)
    const instructions = asString(obj.instructions)
    if (!id || !key || title === null || instructions === null) continue
    const status = obj.status
    const validStatus =
      status === 'pending' || status === 'in_progress' || status === 'completed'
      || status === 'failed' || status === 'skipped'
        ? status
        : 'pending'
    const actorType = obj.updatedByActorType === 'user' || obj.updatedByActorType === 'agent'
      ? obj.updatedByActorType
      : null
    result.push({
      id,
      sequence: typeof obj.sequence === 'number' ? obj.sequence : 0,
      key,
      title,
      instructions,
      status: validStatus,
      note: asString(obj.note),
      progress: (obj.progress ?? null) as Prisma.JsonValue | null,
      updatedByActorType: actorType,
      updatedByActorId: asString(obj.updatedByActorId),
      completedAt: asDate(obj.completedAt),
    })
  }
  return result.sort((a, b) => a.sequence - b.sequence)
}

export const serializeAgentTodoSteps = (
  steps: readonly AgentTodoStepEntry[],
): Prisma.InputJsonValue =>
  steps.map((step) => ({
    id: step.id,
    sequence: step.sequence,
    key: step.key,
    title: step.title,
    instructions: step.instructions,
    status: step.status,
    note: step.note,
    progress: step.progress,
    updatedByActorType: step.updatedByActorType,
    updatedByActorId: step.updatedByActorId,
    completedAt: step.completedAt ? step.completedAt.toISOString() : null,
  }))

export type RunCoreDocumentSnapshotEntry = {
  id: string
  versionId: string
  role: 'identity' | 'working_rules'
  createdAt: string
}

export const parseRunCoreDocumentSnapshots = (
  value: Prisma.JsonValue | null | undefined,
): RunCoreDocumentSnapshotEntry[] => {
  if (!Array.isArray(value)) return []
  const result: RunCoreDocumentSnapshotEntry[] = []
  for (const raw of value) {
    const obj = asRecord(raw)
    if (!obj) continue
    const versionId = asString(obj.versionId)
    const role = obj.role
    if (!versionId || (role !== 'identity' && role !== 'working_rules')) continue
    result.push({
      id: asString(obj.id) ?? '',
      versionId,
      role,
      createdAt: asString(obj.createdAt) ?? new Date(0).toISOString(),
    })
  }
  return result
}

export type AgentListingFindingDecisionEntry = {
  id: string
  itemId: string
  findingId: string
  itemDigest: string
  decidedByUserId: string
  decidedAt: Date
}

export const parseAgentListingFindingDecisions = (
  value: Prisma.JsonValue | null | undefined,
): AgentListingFindingDecisionEntry[] => {
  if (!Array.isArray(value)) return []
  const result: AgentListingFindingDecisionEntry[] = []
  for (const raw of value) {
    const obj = asRecord(raw)
    if (!obj) continue
    const itemId = asString(obj.itemId)
    const findingId = asString(obj.findingId)
    const itemDigest = asString(obj.itemDigest)
    const decidedByUserId = asString(obj.decidedByUserId)
    if (!itemId || !findingId || !itemDigest || !decidedByUserId) continue
    result.push({
      id: asString(obj.id) ?? '',
      itemId,
      findingId,
      itemDigest,
      decidedByUserId,
      decidedAt: asDate(obj.decidedAt) ?? new Date(0),
    })
  }
  return result
}

export const serializeAgentListingFindingDecisions = (
  entries: readonly AgentListingFindingDecisionEntry[],
): Prisma.InputJsonValue =>
  entries.map((entry) => ({
    id: entry.id,
    itemId: entry.itemId,
    findingId: entry.findingId,
    itemDigest: entry.itemDigest,
    decidedByUserId: entry.decidedByUserId,
    decidedAt: entry.decidedAt.toISOString(),
  }))
