/** IDs request an effect; the native producer derives and verifies its actual audience and parents. */
export type NotificationIntentInput = Readonly<(
  | { kind: 'mention' | 'announcement'; messageId: string }
  | { kind: 'approval_requested'; approvalId: string }
  | { kind: 'knowledge_published'; pageId: string; versionId: string }
  | { kind: 'task_assigned'; taskId: string; eventKey: string }
) & { recipientUserIds: readonly string[] }>

export type NotificationIntentPreparation = Readonly<{
  /** These IDs have queued metadata intents; they are not delivered alerts. */
  preparedRecipientUserIds: readonly string[]
  /** Entitled recipients without an original registered endpoint remain explicitly unavailable. */
  unavailableRecipientUserIds: readonly string[]
}>

export type NotificationEndpointInput = Readonly<{ endpointKind: 'native' | 'web'; endpointId: string }>
export type NotificationEndpointBinding = NotificationEndpointInput & Readonly<{
  registered: true
  selectionGeneration: string
  handoffGeneration: string
}>

export type NotificationEndpointRetirement = NotificationEndpointInput & Readonly<{
  retired: true
  pushRegistrationVersion: string
  selectionGeneration: string
  handoffGeneration: string
}>
