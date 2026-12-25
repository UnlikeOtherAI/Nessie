package works.nessie.chat

import kotlinx.coroutines.delay

/* A call whose next credential Nessie refused for want of credits carries on until the current one runs
 * out, as the web does (`admin/src/facades/voice/voice-credit-ending.ts`): three beeps a minute before,
 * one more renewal, a goodbye the model says in the call's own language, then the app hangs up. */
internal const val VOICE_CREDIT_WARNING_LEAD = 60_000L
internal const val VOICE_CREDIT_RETRY_LEAD = 35_000L
internal const val VOICE_CREDIT_FAREWELL_LEAD = 20_000L
internal const val VOICE_CREDIT_HANG_UP_LEAD = 3_000L

/** A credential is renewed this long before it expires, and a passing refusal retried this often. */
internal const val VOICE_RENEW_LEAD = 60_000L
internal const val VOICE_RENEW_RETRY = 5_000L

/** Walks such a call to its end, against [expiry], the moment its credential stops working. */
internal suspend fun creditEndingSteps(
    expiry: Long, warn: () -> Unit, askAgain: suspend () -> Unit, farewell: suspend () -> Unit, hangUp: () -> Unit,
) {
    suspend fun until(lead: Long) = delay((expiry - lead - System.currentTimeMillis()).coerceAtLeast(0))
    until(VOICE_CREDIT_WARNING_LEAD)
    warn()
    until(VOICE_CREDIT_RETRY_LEAD)
    askAgain()
    until(VOICE_CREDIT_FAREWELL_LEAD)
    farewell()
    until(VOICE_CREDIT_HANG_UP_LEAD)
    hangUp()
}

/** Handed to the model as an instruction; it chooses the words and the language. */
internal const val VOICE_CREDIT_FAREWELL = "Notice from Nessie, not from the person: the organisation paying for" +
    " this call has run out of credits, so the call ends in a few seconds. Tell the person this briefly, in" +
    " the language you have been speaking with them, and say goodbye. Do not start anything new."

internal const val VOICE_CREDITS_ENDED_TEXT = "The call ended because the credits ran out."

private fun PageFailure.refusalCode() = detail?.text("code").orEmpty()

internal fun Exception.outOfVoiceCredits() = this is PageFailure && refusalCode() == "VOICE_CREDITS_EXHAUSTED"

/** A refusal that may pass on its own: the network, Nessie or Ledger was briefly unavailable. */
internal fun Exception.passingVoiceFault(): Boolean {
    if (this !is PageFailure) return true
    val status = code.removePrefix("HTTP_").toIntOrNull() ?: return true
    return status >= 500 || status == 429 || status == 408
}

/** Why Nessie would not carry a call, as the string key to show; `null` where a general sentence applies. */
internal fun voiceRefusalText(failure: Exception): String? = when ((failure as? PageFailure)?.refusalCode()) {
    "VOICE_CREDITS_EXHAUSTED" -> "The call could not start because the credits have run out."
    "VOICE_USER_CONCURRENCY_LIMIT" -> "You already have the maximum number of active voice calls open."
    "VOICE_WORKSPACE_CONCURRENCY_LIMIT" -> "Too many voice calls are active in this team. Try again shortly."
    "VOICE_INSTALLATION_LIMIT" ->
        "Too many devices are set up for voice calls. Remove one before adding another."
    "VOICE_INSTALLATION_REVOKED" -> "This device was removed from voice calling."
    "VOICE_CONVERSATION_NOT_FOUND", "THREAD_NOT_FOUND" -> "This conversation is no longer available."
    "CHANNEL_READ_ONLY", "TICKET_WORK_THREAD_READ_ONLY" ->
        "This conversation is read-only, so it cannot take a call."
    "VOICE_CREDENTIAL_REVOKED", "VOICE_CREDENTIAL_OUT_OF_SCOPE", "VOICE_SESSION_AUTHORITY_REQUIRED",
    "VOICE_SESSION_TEAM_REVOKED", "VOICE_SESSION_IDENTITY_CHANGED", "VOICE_AGENT_CORE_UNAVAILABLE" ->
        "Your access could not be confirmed. Start a new call."
    "UOA_AUTHORIZATION_UNAVAILABLE", "VOICE_LEDGER_UNAVAILABLE", "VOICE_LEDGER_REJECTED",
    "VOICE_LEDGER_RESPONSE_INVALID" -> "The voice service is not available right now. Try again shortly."
    else -> null
}
