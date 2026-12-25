package works.nessie.chat

import org.json.JSONObject

internal const val OPENAI_TRANSPORT = "openai-webrtc"

/**
 * What OpenAI says on a call's data channel, and what the app says back (`openai-realtime-protocol.ts`). The app
 * holds no OpenAI credential: Nessie sets the session up and only hands back the answer to the app's offer.
 */
internal sealed interface OpenAiEvent {
    data object Started : OpenAiEvent
    data class Heard(val text: String, val whole: Boolean) : OpenAiEvent
    data class Said(val text: String, val whole: Boolean) : OpenAiEvent
    /** OpenAI wants the agent's own run to answer. */
    data class Delegation(val id: String) : OpenAiEvent
    data class Usage(val seconds: Double?, val standby: Double?) : OpenAiEvent
    data object Closed : OpenAiEvent
}

/** `null` for anything this app does not read. OpenAI's own error words are not read, so no log can hold them. */
internal fun openAiEvent(raw: String): OpenAiEvent? {
    val event = runCatching { JSONObject(raw) }.getOrNull() ?: return null
    fun words(whole: Boolean): Pair<String, Boolean>? {
        val text = listOf("delta", "transcript", "text").firstNotNullOfOrNull { event.opt(it) as? String }.orEmpty()
        val last = whole || event.opt("final") == true
        return if (text.isEmpty() && !last) null else text to last
    }
    val type = event.opt("type") as? String ?: return null
    return when (type) {
        "session.started" -> OpenAiEvent.Started
        "session.input_transcript.delta", "session.input_transcript.completed" ->
            words(type.endsWith("completed"))?.let { OpenAiEvent.Heard(it.first, it.second) }
        "session.output_transcript.delta", "session.output_transcript.completed", "session.output_transcript.done" ->
            words(!type.endsWith("delta"))?.let { OpenAiEvent.Said(it.first, it.second) }
        "session.delegation.created" -> {
            val id = event.optJSONObject("delegation")?.opt("id") as? String
                ?: event.opt("delegation_id") as? String ?: event.opt("id") as? String
            if (id.isNullOrEmpty()) null else OpenAiEvent.Delegation(id)
        }
        "session.usage.updated" -> {
            val usage = event.optJSONObject("usage") ?: event
            OpenAiEvent.Usage(
                usage.seconds("active_seconds", "activeSeconds", "seconds", "total_seconds"),
                usage.seconds("standby_seconds", "standbySeconds"))
        }
        "session.closed" -> OpenAiEvent.Closed
        else -> null
    }
}

private fun JSONObject.seconds(vararg keys: String): Double? =
    keys.firstNotNullOfOrNull { key -> (opt(key) as? Number)?.toDouble()?.takeIf { it.isFinite() && it >= 0 } }

/** Has the model say something in its own voice; [delegation] names the request it answers. */
internal fun openAiCommentary(text: String, delegation: String? = null): String? {
    val content = text.trim()
    if (content.isEmpty()) return null
    val item = JSONObject().put("content", content)
    if (delegation != null) item.put("delegation_id", delegation)
    return JSONObject().put("type", "session.commentary.append").put("item", item).toString()
}

internal fun openAiMute(muted: Boolean): String =
    JSONObject().put("type", if (muted) "session.input_audio.mute" else "session.input_audio.unmute").toString()

internal fun openAiClose(): String = JSONObject().put("type", "session.close").toString()

/**
 * Writes a spoken event into the call's record and says whether the assistant is speaking, or `null` where that
 * does not change. Either side speaking closes what the other was saying (`openai-webrtc-transport.ts`), so a
 * person who talks over an answer keeps the part of it that was said. [closed] runs as each line is finished.
 */
internal fun CallTranscript.record(event: OpenAiEvent, elapsed: Long, closed: () -> Unit): Boolean? {
    fun close() {
        turnComplete()
        closed()
    }
    fun words(role: String, text: String, whole: Boolean) {
        if (speaking != role && speaking.isNotEmpty()) close()
        if (!whole) {
            if (text.isNotBlank() || speaking == role) append(role, text, elapsed)
        } else {
            if (text.isNotBlank()) replace(role, text, elapsed)
            close()
        }
    }
    return when (event) {
        is OpenAiEvent.Heard -> {
            words("user", event.text, event.whole)
            false
        }
        is OpenAiEvent.Said -> {
            words("assistant", event.text, event.whole)
            !event.whole
        }
        is OpenAiEvent.Delegation, OpenAiEvent.Closed -> {
            close()
            false
        }
        OpenAiEvent.Started, is OpenAiEvent.Usage -> null
    }
}
