package works.nessie.chat

import android.util.Base64
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject

private const val endpoint = "wss://generativelanguage.googleapis.com/ws/" +
    "google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained"

internal fun liveRequest(setup: JSONObject): Request {
    require(setup.text("websocketUrl") == endpoint && setup.text("accessToken").isNotEmpty())
    val url = endpoint.replaceFirst("wss:", "https:").toHttpUrl().newBuilder()
        .addQueryParameter("access_token", setup.getString("accessToken")).build()
    return Request.Builder().url(url).build()
}

internal fun liveSetup(config: JSONObject, lease: JSONObject, handle: String): String {
    val input = JSONObject().put("automaticActivityDetection", JSONObject()
        .put("startOfSpeechSensitivity", "START_SENSITIVITY_LOW").put("prefixPaddingMs", 650)
        .put("endOfSpeechSensitivity", "END_SENSITIVITY_LOW").put("silenceDurationMs", 2200))
        .put("activityHandling", "START_OF_ACTIVITY_INTERRUPTS").put("turnCoverage", "TURN_INCLUDES_ONLY_ACTIVITY")
    val voice = JSONObject().put("prebuiltVoiceConfig", JSONObject().put("voiceName", config.getString("voiceName")))
    val generation = JSONObject().put("responseModalities", JSONArray().put("AUDIO"))
        .put("speechConfig", JSONObject().put("voiceConfig", voice))
    val resume = JSONObject()
    if (handle.isNotBlank()) resume.put("handle", handle)
    val model = lease.getString("model").removePrefix("models/")
    val payload = JSONObject().put("model", "models/$model").put("generationConfig", generation)
        .put("realtimeInputConfig", input).put("sessionResumption", resume)
        .put("inputAudioTranscription", JSONObject()).put("outputAudioTranscription", JSONObject())
        .put("contextWindowCompression", JSONObject().put("slidingWindow", JSONObject()))
        .put("systemInstruction", JSONObject().put("parts", JSONArray()
            .put(JSONObject().put("text", config.getString("systemInstruction")))))
    val declarations = lease.optJSONArray("functionDeclarations")
    if (declarations != null && declarations.length() > 0) {
        payload.put("tools", JSONArray().put(JSONObject().put("functionDeclarations", declarations)))
    }
    return JSONObject().put("setup", payload).toString()
}

internal fun liveHistory(config: JSONObject): String? {
    val turns = config.rows("seedTurns").map {
        JSONObject().put("role", it.getString("role"))
            .put("parts", JSONArray().put(JSONObject().put("text", it.getString("text"))))
    }
    if (turns.isEmpty()) return null
    return JSONObject().put("clientContent", JSONObject().put("turns", JSONArray(turns))
        .put("turnComplete", false)).toString()
}

internal fun liveInput(data: JSONObject) = JSONObject().put("realtimeInput", data).toString()

internal fun livePcm(bytes: ByteArray) = liveInput(JSONObject().put("audio",
    JSONObject().put("mimeType", "audio/pcm;rate=16000").put("data", Base64.encodeToString(bytes, Base64.NO_WRAP))))

internal fun toolResponse(id: String, name: String, result: Any): String {
    val response = JSONObject().put("name", name).put("id", id).put("response", JSONObject().put("result", result))
    return JSONObject().put("toolResponse", JSONObject().put("functionResponses", JSONArray().put(response))).toString()
}

internal data class CallLine(val mine: Boolean, val text: String)

internal class CallTranscript {
    val lines = JSONArray()
    private var last = ""
    /** Rows the turn being spoken has filled so far; a very long one runs over into the next. */
    private var filled = 0

    /** Whose turn is being spoken, or empty between turns. */
    val speaking: String get() = last

    /** The whole text of a turn, in place of the pieces it came in. */
    fun replace(role: String, value: String, elapsed: Long) {
        if (last != role) append(role, value, elapsed)
        else if (filled == 1) lines.getJSONObject(lines.length() - 1).put("text", value.trim().take(4000))
    }

    fun append(role: String, value: String, elapsed: Long): String {
        if (value.isEmpty()) return ""
        var index = lines.length() - 1
        val prior = lines.optJSONObject(index)?.text("text").orEmpty()
        if (last != role || prior.length + value.length > 4000) {
            if (lines.length() >= 2000) return value
            lines.put(JSONObject().put("speaker", role).put("text", "").put("atMs", elapsed))
            index++
            filled = if (last == role) filled + 1 else 1
            last = role
        }
        val row = lines.getJSONObject(index)
        val updated = (row.text("text") + value).take(4000)
        row.put("text", updated)
        return updated
    }
    fun turnComplete() { last = "" }

    /** The last lines said, the ones still being spoken included. */
    fun recent(limit: Int): List<CallLine> = (maxOf(0, lines.length() - limit) until lines.length()).map {
        val line = lines.getJSONObject(it)
        CallLine(line.text("speaker") == "user", line.text("text"))
    }
}
