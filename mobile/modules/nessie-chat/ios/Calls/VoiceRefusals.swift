/// Why a voice call would not start or carry on, in the person's language. The codes are Nessie's own
/// (`api/src/services/voice`) and the call engine's; `nil` means the caller's general sentence applies.
@MainActor func voiceRefusalText(_ code: String) -> String? {
  switch code {
  case "VOICE_CREDITS_ENDED":
    return L("The call ended because the credits ran out.")
  case "VOICE_CREDITS_EXHAUSTED":
    return L("The call could not start because the credits have run out.")
  case "VOICE_USER_CONCURRENCY_LIMIT":
    return L("You already have the maximum number of active voice calls open.")
  case "VOICE_WORKSPACE_CONCURRENCY_LIMIT":
    return L("Too many voice calls are active in this team. Try again shortly.")
  case "VOICE_INSTALLATION_LIMIT":
    return L("Too many devices are set up for voice calls. Remove one before adding another.")
  case "VOICE_INSTALLATION_REVOKED":
    return L("This device was removed from voice calling.")
  case "VOICE_CONVERSATION_NOT_FOUND", "THREAD_NOT_FOUND":
    return L("This conversation is no longer available.")
  case "CHANNEL_READ_ONLY", "TICKET_WORK_THREAD_READ_ONLY":
    return L("This conversation is read-only, so it cannot take a call.")
  case "VOICE_CREDENTIAL_REVOKED", "VOICE_CREDENTIAL_OUT_OF_SCOPE", "VOICE_SESSION_AUTHORITY_REQUIRED",
    "VOICE_SESSION_TEAM_REVOKED", "VOICE_SESSION_IDENTITY_CHANGED", "VOICE_AGENT_CORE_UNAVAILABLE":
    return L("Your access could not be confirmed. Start a new call.")
  case "UOA_AUTHORIZATION_UNAVAILABLE", "VOICE_LEDGER_UNAVAILABLE", "VOICE_LEDGER_REJECTED",
    "VOICE_LEDGER_RESPONSE_INVALID":
    return L("The voice service is not available right now. Try again shortly.")
  case "MICROPHONE_DENIED":
    return L("Nessie needs the microphone for calls. Turn it on in Settings › Nessie.")
  case "VOICE_USAGE_UNREADABLE":
    return L("Saved call usage could not be read on this device. Restore storage before another call.")
  case "VOICE_USAGE_NOT_SAVED":
    return L("Call usage could not be saved on this device. Free storage before another call.")
  case "VOICE_DEVICE_CANNOT_CALL":
    return L("This device cannot place calls.")
  case "VOICE_CALL_IN_PROGRESS":
    return L("A call is already in progress.")
  default:
    return nil
  }
}
