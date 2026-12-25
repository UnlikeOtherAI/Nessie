package works.nessie.chat

import org.json.JSONObject

// AgentFailureNoticeSchema uses stable codes. The values are NativeChat catalogue
// keys shared with ChatAgentFailureNotice, including the positional arguments.
internal val noticeKeys = mapOf(
    "skill_unavailable" to "A required skill is unavailable or was withdrawn. Repair this agent’s selection in Skills, then retry.",
    "skill_context_limit" to "Always loaded skills exceed this task’s context limit. Choose fewer in this agent’s Skills tab, then retry.",
    "skill_parent_policy" to "This delegate requires a skill its parent run does not allow. Review both agents’ Skills selections before retrying.",
    "credentials_missing" to "No API key is configured for the model provider. Ask a team owner or admin to add the provider credential, then try again.",
    "credentials_scope" to "The team AI service credential is not permitted to use the configured model. Ask a team owner or admin to update its allowed model scope, then try again.",
    "auth_permanent" to "The model provider rejected its API key. Ask a team owner or admin to update the provider credential, then try again.",
    "auth" to "The model provider could not authenticate this request. Ask a team owner or admin to verify the provider credential, then try again.",
    "provider_forbidden" to "The model provider refused this request: the deployment's credential is not permitted to use the configured model. Ask a team owner or admin to check the configured model against what the credential allows, then try again.",
    "rate_limit" to "The model provider is rate limited. Please try again shortly.",
    "root_usage_unknown" to "I stopped because I could not confirm how much this work had already used, so I did not risk repeating any of it. Send your request again and I will start it afresh.",
    "requester_identity" to "I can't act for you right now because your sign-in has changed. Sign in again, then ask me again.",
    "identity_authority_unavailable" to "I couldn't confirm your access right now. Please try again shortly.",
    "billing" to "The model provider reported a billing or quota problem. Ask a team owner or admin to review the provider account, then try again.",
    "billing_configuration" to "The AI service cannot authorize usage because its billing configuration needs repair. Ask the service administrator to repair it, then try again.",
    "provider_connection_unavailable" to "The configured model service has no usable provider connection. Ask a service administrator to check the provider connection and account, then try again.",
    "context_overflow" to "This conversation is too long for the configured model. Start a new conversation or ask a shorter follow-up.",
    "transient" to "The model provider is temporarily unavailable. Please try again shortly.",
    "overloaded" to "The model provider is overloaded. Please try again in a few minutes.",
    "model_not_found" to "The configured model was not found. Ask a team owner or admin to check the model configuration.",
    "content_filter" to "The model provider blocked this request under its content policy. Try rephrasing it.",
    "private_agent_placement" to "This private agent can only run in its private home conversation.",
    "global_agent_placement" to "This built-in agent can only run in your private conversation with it.",
    "format" to "The model provider returned an invalid response. Please try again.",
    "empty_response" to "The model provider returned no final answer. Please try again.",
    "provider_output_limit" to "The model provider reached its response limit before finishing. Please try again with a narrower request.",
    "unknown" to "I could not complete that request because the assistant service encountered an unexpected error. Please try again; if it keeps happening, ask a team owner or admin to check the worker logs.",
    "provider_rejected" to "The model provider%1\$@ rejected this request for the configured model%2\$@. Ask a team owner or admin to check the model configuration.",
    "image_rejected" to "The model provider%1\$@ rejected the images in this request for the configured model%2\$@. Ask a team owner or admin to check the model configuration.",
    "timeout" to "The model provider is temporarily unavailable. Please try again shortly.",
    "credits_exhausted" to "Your team has no AI credits remaining. Ask a billing manager to add credits or update billing in Credits and billing (/admin/billing), then try again.",
    "root_allowance_exhausted" to "This task's execution allowance is exhausted. I stopped before finishing; retrying will not increase the allowance.",
    "root_input_allowance" to "The next request cannot fit within this task's remaining token allowance. I stopped before finishing. Retrying will not increase the allowance.",
    "local_inference" to "The local model on your computer could not answer this request. Try again; if it keeps happening, open that computer under Computers and check the AI that runs on it.",
    "local_source_permission" to "This request includes sources your computer is not currently allowed to receive. Review the source permissions or use an authorized computer. No request was sent to the local model.",
    "local_configuration" to "The local model's configuration on your computer changed. Select the model again in this agent's Model and limits.",
    "local_endpoint_unavailable" to "The local model server on your computer did not answer. Check that it is running, then try again.",
    "local_endpoint_protocol" to "The local model server on your computer answered in a form Nessie could not read. Try again; if it keeps happening, check that server's version.",
    "local_response_too_large" to "The local model server on your computer answered with more than Nessie reads. Try a narrower request.",
    "local_context_overflow" to "This conversation is longer than the local model on your computer serves. Start a new conversation or ask a shorter follow-up.",
    "local_receipt_missing" to "Your computer did not confirm receipt of this local model request. Check that Nessie Computer is running and connected, then try again.",
    "local_connection_lost" to "Your computer stopped confirming this local model request. Check that Nessie Computer is running and connected, then try again.",
    "local_pickup_deadline" to "Your computer did not pick up this request before its deadline. Check that Nessie Computer is running there and that its AI shows as online under Computers, then try again.",
    "local_generation_deadline" to "The local model on your computer did not finish before this request’s deadline. Try a shorter request, or lower this agent’s effort.",
    "local_cli_signed_out" to "%1\$@ on %2\$@ is signed out. Run `%3\$@` on that computer to sign in, then try again.",
    "local_cli_not_installed" to "%1\$@ is no longer on %2\$@. Install it there and sign in, or choose another model in this agent's Model and limits.",
    "local_cli_unsupported" to "%1\$@ on %2\$@ is missing a setting Nessie needs. Update %1\$@ there, then try again.",
    "local_cli_stopped" to "This request was stopped on %@. Send your message again to continue.",
    "local_cli_incomplete" to "%1\$@ on %2\$@ ended without a complete answer. Try again.",
    "local_cli_changed" to "%1\$@ on %2\$@ was updated or switched account during this request. Try again.",
    "work_idle" to "%1\$@ stopped waiting: %2\$@ showed no sign of life.",
    "context_evidence_capacity" to "I stopped: this task kept more tool results than its 32 MB working archive holds, even after clearing the oldest ones. The work saved so far is intact. Ask me to continue in a new message; a new run starts with a fresh archive.",
)

internal fun PageCopy.messageText(message: JSONObject): String {
    val metadata = message.obj("metadata")
    // The server writes a missed call in English and marks it; the marker is what says to translate it.
    if (message.text("role") == "assistant" && metadata.text("kind") == "call_missed") {
        return invoke("incomingCall.missed")
    }
    if (!metadata.has("agentFailureNotice")) return runNoticeText(this, message) ?: message.text("content")
    if (message.text("role") != "assistant" || metadata.text("authorship") == "person") return message.text("content")
    val notice = metadata.obj("agentFailureNotice")
    val key = notice.text("key")
    fun unknown() = invoke(noticeKeys.getValue("unknown"))
    val format = noticeKeys[key] ?: return unknown()
    for (arg in listOf("provider", "model", "agent", "subject", "computer", "command")) {
        if (notice.has(arg) && notice.opt(arg) !is String) return unknown()
    }
    if (notice.has("minutes")) {
        val minutes = (notice.opt("minutes") as? Number)?.toDouble() ?: return unknown()
        if (minutes !in 1.0..9007199254740991.0 || minutes % 1.0 != 0.0) return unknown()
    }
    return when (key) {
        "provider_rejected", "image_rejected" -> invoke(format,
            notice.text("provider").let { if (it.isEmpty()) "" else " ($it)" },
            notice.text("model").let { if (it.isEmpty()) "" else " `$it`" })
        "work_idle" -> invoke(format, notice.text("agent"), notice.text("subject"))
        "local_cli_signed_out" -> invoke(format, notice.text("subject"), notice.text("computer"), notice.text("command"))
        "local_cli_stopped" -> invoke(format, notice.text("computer"))
        "local_cli_not_installed", "local_cli_unsupported", "local_cli_incomplete", "local_cli_changed" ->
            invoke(format, notice.text("subject"), notice.text("computer"))
        else -> invoke(format)
    }
}

/** The last message of a conversation as a list row says it: a server notice in the reader's language. */
internal fun PageCopy.lastMessageLine(row: JSONObject): String {
    val notice = row.optJSONObject("lastMessageNotice") ?: return row.text("lastMessagePreview")
    val key = if (notice.has("version")) "agentPresentationNotice" else "agentFailureNotice"
    return messageText(JSONObject().put("role", "assistant").put("content", row.text("lastMessagePreview"))
        .put("metadata", JSONObject().put(key, notice)))
}

/** Why a form was refused, as the web says it: by status, never in the server's words. */
internal fun PageCopy.formRefusal(error: Exception, fallback: String): String = this(
    when ((error as? PageFailure)?.code) {
        "HTTP_401" -> "Your session has expired. Sign in again."
        "HTTP_403" -> "You do not have permission to do that."
        "HTTP_502", "HTTP_503", "HTTP_504" -> "The service is temporarily unavailable. Try again in a moment."
        else -> fallback
    },
)
