/**
 * Public cross-section facade for the `messaging` section.
 *
 * Every other API section or platform hook that needs messaging domain facts,
 * contracts, or voice-credential verification must import them exclusively
 * through this module.
 */
export {
  ThreadMessageRecordSchema,
  ThreadRecordSchema,
  toAttachmentRecord,
  type RunThinkingEntry,
  type RunThinkingLog,
  type ThreadThinking,
} from './contracts/messaging.js'
export {
  getAttentionSummary,
  listUserAlerts,
  markUserAlertsRead,
} from './services/alerts.js'
export { ChannelPostForbiddenError } from './services/channel-posting-policy.js'
export {
  createChannelForUser,
  deleteChannel,
  joinPublicChannel,
  listChannelsForUser,
  setChannelArchived,
  updateChannel,
} from './services/channels.js'
export {
  createThreadMessage,
  messageEmbeddingForSender,
} from './services/message-create.js'
export {
  deliverCreatedMessage,
  publishMessageNew,
  publishMessageReply,
} from './services/message-delivery.js'
export {
  listThreadMessages,
  mapMessageRecord,
  mapMessageRecordWithAttachments,
  messageInclude,
} from './services/message-read-model.js'
export {
  findThreadForUser,
  markThreadRead,
} from './services/message-read-state.js'
export { createKnowledgePublicationAttention } from './services/push-attention.js'
export { nextPushRegistrationGeneration } from './services/push-registration-generation.js'
export { listThreadActivity } from './services/thread-activity.js'
export {
  isVoiceCredentialToken,
  touchVoiceDeviceCredential,
  verifyVoiceDeviceCredential,
} from './services/voice/voice-device-credential.js'
