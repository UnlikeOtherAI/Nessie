import { readTeamContentContext, scopedContentStorageKey } from '../../lib/team-content-context'
import type {
  ConnectVoiceWebrtcResponse,
  ReportVoiceUsageResponse,
  SubmitVoiceTranscriptResponse,
  VoiceAssistantRepliesResponse,
  VoiceAssistantReply,
  VoiceDeviceToken,
  VoiceInstallationPlatform,
  VoiceInstallationRecord,
  VoiceProvider,
  VoiceSendToAssistantResponse,
  VoiceSessionCredential,
  VoiceSessionRotation,
  VoiceToolCallResponse,
  VoiceTranscriptLine,
} from '@nessie/schemas'

import type { ApiClient } from '../../lib/api-client'
import type { UsageReport } from './voice-usage-outbox'

/**
 * The Nessie half of a voice call: everything except the audio, which goes
 * straight to Google.
 *
 * Kept as one thin module so the call controller reads as lifecycle rather
 * than as URLs, and so the same surface can back a native client later.
 */

const INSTALLATION_STORAGE_KEY = 'nessie.voice.installation-id'
const NATIVE_INSTALLATION_STORAGE_KEY = 'nessie.voice.native-installation-id'

export type VoiceApi = ReturnType<typeof createVoiceApi>

export const createVoiceApi = (apiClient: ApiClient, context = readTeamContentContext()) => {
  const installationKey = scopedContentStorageKey(INSTALLATION_STORAGE_KEY, context)
  const nativeInstallationKey = scopedContentStorageKey(NATIVE_INSTALLATION_STORAGE_KEY, context)
  return ({
  /**
   * Returns this browser's installation id, registering one on first use.
   *
   * The id is server-minted — a client-chosen identifier would let one account
   * multiply Ledger's per-device budget reservations. Only the opaque handle
   * is cached locally, and a stale one is re-registered rather than trusted.
   */
  ensureInstallation: async (): Promise<string> => {
    const cached = readCachedInstallationId(installationKey)
    if (cached) return cached
    const installation = await apiClient.post<VoiceInstallationRecord>(
      '/api/v1/messaging/voice/installations',
      { platform: 'web', label: describeBrowser() },
    )
    writeCachedInstallationId(installationKey, installation.id)
    return installation.id
  },

  /**
   * Registers a slot for the device the *native* layer will call from.
   *
   * Separate from the browser's own installation because Ledger reserves daily
   * budget per slot and the two are different devices as far as that budget is
   * concerned — the phone's app and the phone's browser can each hold a call.
   * Cached under its own key for the same reason.
   */
  ensureNativeInstallation: async (
    platform: VoiceInstallationPlatform,
    label: string,
  ): Promise<string> => {
    const key = platform === 'android' && nativeInstallationKey ? `${nativeInstallationKey}:android` : nativeInstallationKey
    const cached = readCachedInstallationId(key)
    if (cached) return cached
    const installation = await apiClient.post<VoiceInstallationRecord>(
      '/api/v1/messaging/voice/installations',
      { platform, label },
    )
    writeCachedInstallationId(key, installation.id)
    return installation.id
  },

  /**
   * Mints the voice-scoped credential the native layer holds during a call.
   *
   * Session auth, from the WebView, once: a credential that could mint its
   * successor would outlive the sign-out that should have ended it, so renewal
   * is the native side's own refresh exchange rather than another trip here.
   */
  mintDeviceToken: (installationId: string): Promise<VoiceDeviceToken> =>
    apiClient.post<VoiceDeviceToken>('/api/v1/messaging/voice/device-token', { installationId }),

  forgetInstallation: (): void => {
    try {
      if (installationKey) window.localStorage.removeItem(installationKey)
    } catch {
      // Nothing to forget if the store is unavailable.
    }
  },

  startSession: (
    installationId: string,
    target?: { agentId?: string; threadId?: string; provider?: VoiceProvider; supportsFish?: boolean; sdp?: string },
  ): Promise<VoiceSessionCredential> =>
    apiClient.post<VoiceSessionCredential>('/api/v1/messaging/voice/sessions', { installationId, ...target }),

  connectWebrtc: (
    voiceSessionId: string,
    input: { sdp: string },
  ): Promise<ConnectVoiceWebrtcResponse> =>
    apiClient.post<ConnectVoiceWebrtcResponse>(
      `/api/v1/messaging/voice/sessions/${voiceSessionId}/webrtc`,
      input,
    ),

  rotateSession: (
    voiceSessionId: string,
    input?: { sdp?: string },
  ): Promise<VoiceSessionRotation> =>
    apiClient.post<VoiceSessionRotation>(`/api/v1/messaging/voice/sessions/${voiceSessionId}/rotate`, input ?? {}),

  reportUsage: async (report: UsageReport): Promise<ReportVoiceUsageResponse> =>
    apiClient.post<ReportVoiceUsageResponse>(
      `/api/v1/messaging/voice/sessions/${report.voiceSessionId}/usage`,
      {
        sequence: report.sequence,
        ...(report.ledgerSessionId ? { ledgerSessionId: report.ledgerSessionId } : {}),
        model: report.model,
        usage: report.usage,
        ...(report.complete ? { complete: true } : {}),
      },
    ),

  /** Runs one tool the model asked for; everything executes server-side. */
  runTool: (
    voiceSessionId: string,
    call: { providerCallId: string; name: string; args: Record<string, unknown> },
  ): Promise<VoiceToolCallResponse> =>
    apiClient.post<VoiceToolCallResponse>(
      `/api/v1/messaging/voice/sessions/${voiceSessionId}/tool-call`,
      call,
    ),

  submitTranscript: (
    voiceSessionId: string,
    lines: VoiceTranscriptLine[],
    durationMs: number,
    endedFor?: 'credits_exhausted',
  ): Promise<SubmitVoiceTranscriptResponse> =>
    apiClient.post<SubmitVoiceTranscriptResponse>(
      `/api/v1/messaging/voice/sessions/${voiceSessionId}/transcript`,
      { lines, durationMs, ...(endedFor ? { endedFor } : {}) },
    ),

  endSession: (voiceSessionId: string): Promise<void> =>
    apiClient.post(`/api/v1/messaging/voice/sessions/${voiceSessionId}/end`),

  /**
   * Hands a request to the assistant as an ordinary typed message.
   *
   * The voice-scoped route rather than the generic composer one, so the
   * browser and a native call share a single code path. It writes the message
   * through the same service the composer's route uses, into the call's own
   * thread — which the caller never names — so the run it starts is
   * indistinguishable from a typed one and every existing gate applies
   * without the voice path adding any authority of its own.
   */
  sendToAssistant: (
    voiceSessionId: string,
    text: string,
    providerCallId: string,
  ): Promise<VoiceSendToAssistantResponse> =>
    apiClient.post<VoiceSendToAssistantResponse>(
      `/api/v1/messaging/voice/sessions/${voiceSessionId}/pa-send`,
      { text },
      // Gemini retries a call it did not see answered; its own id is what
      // keeps one spoken request from becoming two runs.
      { 'Idempotency-Key': providerCallId },
    ),

  /**
   * Reads replies that landed after a given message.
   *
   * Polling rather than the thread SSE stream: a run that consumed a
   * privileged source has its live lane cut structurally, so the stream can
   * silently never deliver. A viewer-entitled read always answers correctly —
   * with the reply if the caller may see it, without it if not.
   */
  repliesAfter: async (
    voiceSessionId: string,
    afterMessageId: string,
  ): Promise<VoiceAssistantReply[]> => {
    const page = await apiClient.get<VoiceAssistantRepliesResponse>(
      `/api/v1/messaging/voice/sessions/${voiceSessionId}/replies`
      + `?after=${encodeURIComponent(afterMessageId)}`,
    )
    return page.replies
  },
  })
}

const readCachedInstallationId = (key: string | null): string | null => {
  try {
    return key ? window.localStorage.getItem(key) : null
  } catch {
    return null
  }
}

const writeCachedInstallationId = (key: string | null, id: string): void => {
  try {
    if (key) window.localStorage.setItem(key, id)
  } catch {
    // A private-mode browser re-registers next call; that is a wasted row,
    // not a failure, and the per-user cap still bounds it.
  }
}

/** A human label so a person can tell their devices apart when revoking one. */
const describeBrowser = (): string => {
  const agent = navigator.userAgent
  const browser = /Firefox\//u.test(agent)
    ? 'Firefox'
    : /Edg\//u.test(agent)
      ? 'Edge'
      : /Chrome\//u.test(agent)
        ? 'Chrome'
        : /Safari\//u.test(agent)
          ? 'Safari'
          : 'Browser'
  const platform = /Mac/u.test(agent)
    ? 'macOS'
    : /Windows/u.test(agent)
      ? 'Windows'
      : /Android/u.test(agent)
        ? 'Android'
        : /iPhone|iPad/u.test(agent)
          ? 'iOS'
          : 'web'
  return `${browser} on ${platform}`
}
