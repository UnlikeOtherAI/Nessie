package works.nessie.chat

import android.content.Context
import android.util.AtomicFile
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest

internal fun voiceUsage(source: JSONObject): JSONObject {
    val usage = JSONObject()
    fun count(key: String, field: String) { usage.put(key, source.optLong(field).coerceAtLeast(0)) }
    fun totals(key: String, field: String) {
        val entries = JSONObject()
        for (entry in source.rows(field)) {
            val modality = entry.text("modality")
            if (modality.isNotBlank()) entries.put(modality, entries.optLong(modality) +
                entry.optLong("tokenCount").coerceAtLeast(0))
        }
        usage.put(key, entries)
    }
    count("promptTokens", "promptTokenCount")
    count("cachedPromptTokens", "cachedContentTokenCount")
    count("responseTokens", "responseTokenCount")
    count("toolUsePromptTokens", "toolUsePromptTokenCount")
    count("thoughtTokens", "thoughtsTokenCount")
    count("totalTokens", "totalTokenCount")
    totals("inputModalities", "promptTokensDetails")
    totals("cachedModalities", "cacheTokensDetails")
    totals("outputModalities", "responseTokensDetails")
    totals("toolUsePromptModalities", "toolUsePromptTokensDetails")
    return usage
}

/** Only usage counters and the pending transcript are persisted. The credential
 * stays in memory. Each installation can drain only its own records. IO thread only. */
internal class VoiceLedger(context: Context, private val api: VoiceApi) {
    private val installKey = MessageDigest.getInstance("SHA-256").digest(api.installation.toByteArray())
        .joinToString("") { "%02x".format(it) }
    private val file = AtomicFile(File(context.noBackupFilesDir, "voice-$installKey.json"))
    private val drainLock = Mutex()
    private val entries = try { JSONObject(file.readFully().decodeToString()) }
        catch (_: java.io.FileNotFoundException) { JSONObject() }

    private fun persist() {
        val stream = file.startWrite()
        try {
            stream.write(entries.toString().toByteArray())
            file.finishWrite(stream)
        } catch (error: Exception) {
            file.failWrite(stream)
            throw error
        }
    }

    @Synchronized fun begin(session: JSONObject) {
        for (id in entries.keys()) {
            val call = entries.obj(id)
            if (!call.optBoolean("closed")) finish(id, JSONArray(), 0)
        }
        entries.put(session.getString("voiceSessionId"), JSONObject().put("queue", JSONArray())
            .put("model", session.getString("model")).put("ledger", session.getString("ledgerSessionId")))
        persist()
    }

    @Synchronized fun record(id: String, session: JSONObject, usage: JSONObject) {
        val call = entries.getJSONObject(id)
        call.put("model", session.getString("model")).put("ledger", session.getString("ledgerSessionId"))
        append(call, voiceUsage(usage))
        persist()
    }

    private fun append(call: JSONObject, usage: JSONObject?) {
        val sequence = call.optInt("sequence") + 1
        call.put("sequence", sequence)
        call.getJSONArray("queue").put(JSONObject().put("sequence", sequence).put("model", call.getString("model"))
            .put("ledgerSessionId", call.getString("ledger")).put("usage", usage ?: JSONObject.NULL)
            .put("complete", usage == null))
    }

    @Synchronized fun finish(id: String, transcript: JSONArray, duration: Long) {
        val call = entries.getJSONObject(id)
        if (call.optBoolean("closed")) return
        append(call, null)
        call.put("closed", true)
        if (transcript.length() > 0) call.put("record", JSONObject().put("lines", transcript).put("durationMs", duration))
        persist()
    }

    suspend fun drain() = drainLock.withLock {
        val ids = synchronized(this) { entries.keys().asSequence().toList() }
        for (id in ids) {
            while (true) {
                val report = synchronized(this) { entries.obj(id).optJSONArray("queue")?.optJSONObject(0) }
                val record = synchronized(this) { entries.obj(id).optJSONObject("record") }
                if (report == null && !synchronized(this) { entries.obj(id).optBoolean("closed") }) break
                try {
                    if (report != null) {
                        val ack = api.session(id, "usage", report)
                        check(ack.optInt("acceptedSequence") == report.getInt("sequence"))
                        if (report.optBoolean("complete")) check(ack.optBoolean("complete"))
                    } else if (record != null) api.session(id, "transcript", record)
                    else api.session(id, "end")
                } catch (cancelled: CancellationException) { throw cancelled }
                catch (failure: PageFailure) {
                    // A deleted session cannot accept further telemetry.
                    if (failure.code != "HTTP_404" && failure.code != "HTTP_410" &&
                        failure.detail?.text("code") != "VOICE_TRANSCRIPT_ALREADY_RECORDED") break
                    synchronized(this) { entries.remove(id); persist() }
                    break
                } catch (_: Exception) { break }
                synchronized(this) {
                    if (report != null) entries.obj(id).getJSONArray("queue").remove(0)
                    else entries.remove(id)
                    persist()
                }
                if (report == null) break
            }
        }
    }
}
