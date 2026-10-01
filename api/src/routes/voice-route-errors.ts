import { sendApiError } from '../lib/api.js'
import { TeamScopeError } from '@nessie/db'
import { TeamAdmissionError } from '@nessie/runtime'
import { LedgerVoiceError } from '../services/voice/ledger-gemini-live.js'
import { VoiceSessionError } from '../services/voice/voice-session.js'

/**
 * Maps a voice service refusal onto its response.
 *
 * Native source retirement and a losing renewal race have one uniform
 * refusal. Provider unavailability stays distinct from a retired source;
 * unrelated faults still reach the normal server error handler.
 */
export const sendVoiceError = (
  reply: Parameters<typeof sendApiError>[0],
  error: unknown,
): ReturnType<typeof sendApiError> | null => {
  if (error instanceof VoiceSessionError || error instanceof LedgerVoiceError) {
    return sendApiError(reply, error.status, error.code, error.message)
  }
  if (error instanceof TeamAdmissionError && error.code === 'AUTHORITY_UNAVAILABLE') {
    return sendApiError(reply, 503, 'UOA_AUTHORIZATION_UNAVAILABLE',
      'UnlikeOtherAI could not verify your access. Please retry.')
  }
  if (error instanceof TeamAdmissionError || error instanceof TeamScopeError
    || error && typeof error === 'object' && 'code' in error
      && ['42501', '40001', 'P2004', 'P2010'].includes(String(error.code))) {
    return sendApiError(reply, 401, 'VOICE_CREDENTIAL_REVOKED', 'The original voice authority is no longer active.')
  }
  return null
}
