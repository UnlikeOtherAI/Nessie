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
  source: 'gmail' | 'mailbox' | 'microsoft'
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
    if (source !== 'gmail' && source !== 'mailbox' && source !== 'microsoft') continue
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

export type CommsMessageScreeningMeta = {
  findings: string[]
  rubricVersion: number
  attempts: number
  lastError: string | null
  createdAt: Date
}

export const parseCommsMessageScreeningMeta = (
  value: Prisma.JsonValue | null | undefined,
): CommsMessageScreeningMeta => {
  const obj = asRecord(value)
  return {
    findings: Array.isArray(obj?.findings)
      ? obj.findings.filter((item): item is string => typeof item === 'string')
      : [],
    rubricVersion: typeof obj?.rubricVersion === 'number' ? obj.rubricVersion : 1,
    attempts: typeof obj?.attempts === 'number' ? obj.attempts : 0,
    lastError: asString(obj?.lastError),
    createdAt: asDate(obj?.createdAt) ?? new Date(0),
  }
}

export const serializeCommsMessageScreeningMeta = (
  data: CommsMessageScreeningMeta,
): Prisma.InputJsonValue => ({
  findings: data.findings,
  rubricVersion: data.rubricVersion,
  attempts: data.attempts,
  lastError: data.lastError,
  createdAt: data.createdAt.toISOString(),
})

export type AgentTriggerMcpDependencyEntry = {
  instanceId: string
  credentialRef: string
  pausedHealthRevision: number | null
}

export const parseAgentTriggerMcpDependencies = (
  value: Prisma.JsonValue | null | undefined,
): AgentTriggerMcpDependencyEntry[] => {
  if (!Array.isArray(value)) return []
  const result: AgentTriggerMcpDependencyEntry[] = []
  for (const raw of value) {
    const obj = asRecord(raw)
    if (!obj) continue
    const instanceId = asString(obj.instanceId)
    const credentialRef = asString(obj.credentialRef)
    if (!instanceId || !credentialRef) continue
    result.push({
      instanceId,
      credentialRef,
      pausedHealthRevision: typeof obj.pausedHealthRevision === 'number' ? obj.pausedHealthRevision : null,
    })
  }
  return result
}

export type OutcomeJobConfiguredAgentEntry = {
  id: string
  proposedKey: string
  plannedAgentId: string
  agentId: string | null
  createdAt: Date
}

export const parseOutcomeJobConfiguredAgents = (
  value: Prisma.JsonValue | null | undefined,
): OutcomeJobConfiguredAgentEntry[] => {
  if (!Array.isArray(value)) return []
  const result: OutcomeJobConfiguredAgentEntry[] = []
  for (const raw of value) {
    const obj = asRecord(raw)
    if (!obj) continue
    const proposedKey = asString(obj.proposedKey)
    const plannedAgentId = asString(obj.plannedAgentId)
    if (!proposedKey || !plannedAgentId) continue
    result.push({
      id: asString(obj.id) ?? '',
      proposedKey,
      plannedAgentId,
      agentId: asString(obj.agentId),
      createdAt: asDate(obj.createdAt) ?? new Date(0),
    })
  }
  return result
}

export const serializeOutcomeJobConfiguredAgents = (
  entries: readonly OutcomeJobConfiguredAgentEntry[],
): Prisma.InputJsonValue =>
  entries.map((entry) => ({
    id: entry.id,
    proposedKey: entry.proposedKey,
    plannedAgentId: entry.plannedAgentId,
    agentId: entry.agentId,
    createdAt: entry.createdAt.toISOString(),
  }))

export type ToolImageAttachmentRunEntry = {
  runId: string
  toolCallId: string
  createdAt: Date
}

export const parseToolImageAttachmentRuns = (
  value: Prisma.JsonValue | null | undefined,
): ToolImageAttachmentRunEntry[] => {
  if (!Array.isArray(value)) return []
  const result: ToolImageAttachmentRunEntry[] = []
  for (const raw of value) {
    const obj = asRecord(raw)
    if (!obj) continue
    const runId = asString(obj.runId)
    const toolCallId = asString(obj.toolCallId)
    if (!runId || !toolCallId) continue
    result.push({
      runId,
      toolCallId,
      createdAt: asDate(obj.createdAt) ?? new Date(0),
    })
  }
  return result
}

export const serializeToolImageAttachmentRuns = (
  entries: readonly ToolImageAttachmentRunEntry[],
): Prisma.InputJsonValue =>
  entries.map((entry) => ({
    runId: entry.runId,
    toolCallId: entry.toolCallId,
    createdAt: entry.createdAt.toISOString(),
  }))

export type AgentAccessCredentialTeamEntry = {
  teamId: string
  projectId: string
  uoaIdentity: Prisma.JsonValue | null
  createdAt: Date
}

export const parseAgentAccessCredentialTeams = (
  value: Prisma.JsonValue | null | undefined,
): AgentAccessCredentialTeamEntry[] => {
  if (!Array.isArray(value)) return []
  const result: AgentAccessCredentialTeamEntry[] = []
  for (const raw of value) {
    const obj = asRecord(raw)
    if (!obj) continue
    const teamId = asString(obj.teamId)
    const projectId = asString(obj.projectId)
    if (!teamId || !projectId) continue
    result.push({
      teamId,
      projectId,
      uoaIdentity: (obj.uoaIdentity ?? null) as Prisma.JsonValue | null,
      createdAt: asDate(obj.createdAt) ?? new Date(0),
    })
  }
  return result
}

export const serializeAgentAccessCredentialTeams = (
  entries: readonly AgentAccessCredentialTeamEntry[],
): Prisma.InputJsonValue =>
  entries.map((entry) => ({
    teamId: entry.teamId,
    projectId: entry.projectId,
    uoaIdentity: entry.uoaIdentity as Prisma.InputJsonValue | null,
    createdAt: entry.createdAt.toISOString(),
  }))

export type ExecutorStandingPolicyExecutorEntry = {
  executorId: string
  position: number
  descriptorConfigDigest: string
  localPolicyDigest: string
  createdAt: Date
}

export const parseExecutorStandingPolicyExecutors = (
  value: Prisma.JsonValue | null | undefined,
): ExecutorStandingPolicyExecutorEntry[] => {
  if (!Array.isArray(value)) return []
  const result: ExecutorStandingPolicyExecutorEntry[] = []
  for (const raw of value) {
    const obj = asRecord(raw)
    if (!obj) continue
    const executorId = asString(obj.executorId)
    const descriptorConfigDigest = asString(obj.descriptorConfigDigest)
    const localPolicyDigest = asString(obj.localPolicyDigest)
    if (!executorId || !descriptorConfigDigest || !localPolicyDigest) continue
    result.push({
      executorId,
      position: typeof obj.position === 'number' ? obj.position : result.length,
      descriptorConfigDigest,
      localPolicyDigest,
      createdAt: asDate(obj.createdAt) ?? new Date(0),
    })
  }
  return result.sort((a, b) => a.position - b.position)
}

export const serializeExecutorStandingPolicyExecutors = (
  entries: readonly ExecutorStandingPolicyExecutorEntry[],
): Prisma.InputJsonValue =>
  entries.map((entry) => ({
    executorId: entry.executorId,
    position: entry.position,
    descriptorConfigDigest: entry.descriptorConfigDigest,
    localPolicyDigest: entry.localPolicyDigest,
    createdAt: entry.createdAt.toISOString(),
  }))

export type PayrollApproverLimitsMap = Record<string, string[]>

export const parsePayrollApproverLimits = (
  value: Prisma.JsonValue | null | undefined,
): PayrollApproverLimitsMap => {
  const obj = asRecord(value)
  if (!obj) return {}
  const result: PayrollApproverLimitsMap = {}
  for (const [actorId, ids] of Object.entries(obj)) {
    if (Array.isArray(ids)) {
      result[actorId] = ids.filter((id): id is string => typeof id === 'string')
    }
  }
  return result
}

export type NewsletterSettingsData = {
  picturesSpaceId: string | null
  picturesFolderPageId: string | null
  postalAddress: string
  challengeProvider: string | null
  challengeSiteKey: string | null
  challengeSecretRef: string | null
  brand: Prisma.JsonValue
  createdAt: Date
  updatedAt: Date
}

export const parseNewsletterSettings = (
  value: Prisma.JsonValue | null | undefined,
): NewsletterSettingsData | null => {
  const obj = asRecord(value)
  if (!obj) return null
  return {
    picturesSpaceId: asString(obj.picturesSpaceId),
    picturesFolderPageId: asString(obj.picturesFolderPageId),
    postalAddress: asString(obj.postalAddress) ?? '',
    challengeProvider: asString(obj.challengeProvider),
    challengeSiteKey: asString(obj.challengeSiteKey),
    challengeSecretRef: asString(obj.challengeSecretRef),
    brand: (obj.brand ?? {}) as Prisma.JsonValue,
    createdAt: asDate(obj.createdAt) ?? new Date(0),
    updatedAt: asDate(obj.updatedAt) ?? new Date(0),
  }
}

export const serializeNewsletterSettings = (
  data: NewsletterSettingsData,
): Prisma.InputJsonValue => ({
  picturesSpaceId: data.picturesSpaceId,
  picturesFolderPageId: data.picturesFolderPageId,
  postalAddress: data.postalAddress,
  challengeProvider: data.challengeProvider,
  challengeSiteKey: data.challengeSiteKey,
  challengeSecretRef: data.challengeSecretRef,
  brand: data.brand as Prisma.InputJsonValue,
  createdAt: data.createdAt.toISOString(),
  updatedAt: data.updatedAt.toISOString(),
})

export const USER_READ_STATE_SCOPE = {
  THREAD: 'thread',
  MESSAGE_CONVERSATION: 'message_conversation',
  COMMS_CONVERSATION: 'comms_conversation',
  MESSAGE_UNREAD: 'message_unread',
} as const

export const AGENT_PORTRAIT_OWNER_KIND = {
  TEMPLATE: 'template',
  LISTING: 'listing',
  PERSONAL_ASSISTANT: 'personal_assistant',
} as const

export type ThoughtAuditLogEntry = {
  id: string
  action: string
  actorType: string
  actorId: string
  diff: Prisma.JsonValue | null
  createdAt: Date
}

export const parseThoughtAuditLogs = (
  value: Prisma.JsonValue | null | undefined,
): ThoughtAuditLogEntry[] => {
  if (!Array.isArray(value)) return []
  const result: ThoughtAuditLogEntry[] = []
  for (const raw of value) {
    const obj = asRecord(raw)
    if (!obj) continue
    const action = asString(obj.action)
    const actorType = asString(obj.actorType)
    const actorId = asString(obj.actorId)
    if (!action || !actorType || !actorId) continue
    result.push({
      id: asString(obj.id) ?? '',
      action,
      actorType,
      actorId,
      diff: (obj.diff ?? null) as Prisma.JsonValue | null,
      createdAt: asDate(obj.createdAt) ?? new Date(0),
    })
  }
  return result
}

export type CommsTicketMeta = {
  id: string
  fromMessageId: string | null
  toMessageId: string | null
  createdByUserId: string | null
  createdAt: Date
}

export const parseCommsTicketMeta = (
  value: Prisma.JsonValue | null | undefined,
): CommsTicketMeta | null => {
  const obj = asRecord(value)
  if (!obj) return null
  return {
    id: asString(obj.id) ?? '',
    fromMessageId: asString(obj.fromMessageId),
    toMessageId: asString(obj.toMessageId),
    createdByUserId: asString(obj.createdByUserId),
    createdAt: asDate(obj.createdAt) ?? new Date(0),
  }
}

export type FinanceCashStatementEventEntry = {
  sequence: number
  action: string
  reason: string | null
  endOn: Date
  closingAmount: string
  previousEndOn: Date | null
  previousClosingAmount: string | null
  recordedBalance: string
  recordedAt: Date
  actorId: string
}

export const parseFinanceCashStatementEvents = (
  value: Prisma.JsonValue | null | undefined,
): FinanceCashStatementEventEntry[] => {
  if (!Array.isArray(value)) return []
  const result: FinanceCashStatementEventEntry[] = []
  for (const raw of value) {
    const obj = asRecord(raw)
    if (!obj) continue
    const action = asString(obj.action)
    const actorId = asString(obj.actorId)
    const closingAmount = asString(obj.closingAmount)
    const recordedBalance = asString(obj.recordedBalance)
    if (!action || !actorId || closingAmount === null || recordedBalance === null) continue
    result.push({
      sequence: typeof obj.sequence === 'number' ? obj.sequence : result.length + 1,
      action,
      reason: asString(obj.reason),
      endOn: asDate(obj.endOn) ?? new Date(0),
      closingAmount,
      previousEndOn: asDate(obj.previousEndOn),
      previousClosingAmount: asString(obj.previousClosingAmount),
      recordedBalance,
      recordedAt: asDate(obj.recordedAt) ?? new Date(0),
      actorId,
    })
  }
  return result.sort((a, b) => a.sequence - b.sequence)
}

export type McpAppCurationRevisionEntry = {
  id: string
  revision: number
  snapshot: Prisma.JsonValue
  digest: string
  classification: string
  reviewId: string | null
  state: string
  createdBy: string
  createdAt: Date
  appliedAt: Date | null
}

export const parseMcpAppCurationRevisions = (
  value: Prisma.JsonValue | null | undefined,
): McpAppCurationRevisionEntry[] => {
  if (!Array.isArray(value)) return []
  const result: McpAppCurationRevisionEntry[] = []
  for (const raw of value) {
    const obj = asRecord(raw)
    if (!obj) continue
    const id = asString(obj.id)
    const digest = asString(obj.digest)
    const classification = asString(obj.classification)
    const state = asString(obj.state)
    const createdBy = asString(obj.createdBy)
    if (!id || !digest || !classification || !state || !createdBy) continue
    result.push({
      id,
      revision: typeof obj.revision === 'number' ? obj.revision : result.length + 1,
      snapshot: (obj.snapshot ?? {}) as Prisma.JsonValue,
      digest,
      classification,
      reviewId: asString(obj.reviewId),
      state,
      createdBy,
      createdAt: asDate(obj.createdAt) ?? new Date(0),
      appliedAt: asDate(obj.appliedAt),
    })
  }
  return result.sort((a, b) => a.revision - b.revision)
}

export const serializeMcpAppCurationRevisions = (
  entries: readonly McpAppCurationRevisionEntry[],
): Prisma.InputJsonValue =>
  entries.map((entry) => ({
    id: entry.id,
    revision: entry.revision,
    snapshot: entry.snapshot as Prisma.InputJsonValue,
    digest: entry.digest,
    classification: entry.classification,
    reviewId: entry.reviewId,
    state: entry.state,
    createdBy: entry.createdBy,
    createdAt: entry.createdAt.toISOString(),
    appliedAt: entry.appliedAt ? entry.appliedAt.toISOString() : null,
  }))

export type OutcomeJobArtifactEntry = {
  id: string
  organizationId: string
  kind: string
  resourceId: string
  summary: string | null
  producedByAgentId: string | null
  producedByRunId: string | null
  disclosureBasis: Prisma.JsonValue
  verifiedAt: Date | null
  createdAt: Date
}

export const parseOutcomeJobArtifacts = (
  value: Prisma.JsonValue | null | undefined,
): OutcomeJobArtifactEntry[] => {
  if (!Array.isArray(value)) return []
  const result: OutcomeJobArtifactEntry[] = []
  for (const raw of value) {
    const obj = asRecord(raw)
    if (!obj) continue
    const id = asString(obj.id)
    const organizationId = asString(obj.organizationId)
    const kind = asString(obj.kind)
    const resourceId = asString(obj.resourceId)
    if (!id || !organizationId || !kind || !resourceId) continue
    result.push({
      id,
      organizationId,
      kind,
      resourceId,
      summary: asString(obj.summary),
      producedByAgentId: asString(obj.producedByAgentId),
      producedByRunId: asString(obj.producedByRunId),
      disclosureBasis: (obj.disclosureBasis ?? []) as Prisma.JsonValue,
      verifiedAt: asDate(obj.verifiedAt),
      createdAt: asDate(obj.createdAt) ?? new Date(0),
    })
  }
  return result
}

export const serializeOutcomeJobArtifacts = (
  entries: readonly OutcomeJobArtifactEntry[],
): Prisma.InputJsonValue =>
  entries.map((entry) => ({
    id: entry.id,
    organizationId: entry.organizationId,
    kind: entry.kind,
    resourceId: entry.resourceId,
    summary: entry.summary,
    producedByAgentId: entry.producedByAgentId,
    producedByRunId: entry.producedByRunId,
    disclosureBasis: entry.disclosureBasis as Prisma.InputJsonValue,
    verifiedAt: entry.verifiedAt ? entry.verifiedAt.toISOString() : null,
    createdAt: entry.createdAt.toISOString(),
  }))
