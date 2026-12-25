package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject

/** The person's unsent work on one brief, kept on the device so that closing the sheet loses nothing. */
@Composable
internal fun KeepResearchDraft(
    session: PageSession, id: String, reply: String, lastReply: String, edits: BriefEdits,
    restore: (String, String) -> Unit,
) {
    val store = rememberClientDraftStore(session, "research-brief/$id")
    val words by rememberUpdatedState(reply)
    val last by rememberUpdatedState(lastReply)
    val put by rememberUpdatedState(restore)
    LaunchedEffect(store) {
        val saved = try { store.read() }
        catch (cancelled: kotlinx.coroutines.CancellationException) { throw cancelled }
        catch (_: Exception) { return@LaunchedEffect }
        put(words.ifEmpty { saved.text("reply") }, last.ifEmpty { saved.text("lastReply") })
        if (!edits.dirty()) edits.restore(saved)
        snapshotFlow {
            val draft = edits.snapshot()
            if (words.isNotEmpty()) draft.put("reply", words)
            if (last.isNotEmpty()) draft.put("lastReply", last)
            draft.toString()
        }.collect { store.enqueueEdit(JSONObject(it)) }
    }
}

internal fun BriefEdits.dirty() = pillars != null || settings.isNotEmpty()

internal fun BriefEdits.snapshot(): JSONObject {
    val draft = JSONObject()
    pillars?.let { draft.put("pillars", JSONArray(it)) }
    if (settings.isNotEmpty()) {
        draft.put("settings", JSONObject().also { saved -> settings.forEach { (key, value) -> saved.put(key, value) } })
    }
    return draft
}

internal fun BriefEdits.restore(saved: JSONObject) {
    if (saved.has("pillars")) pillars = saved.researchStrings("pillars")
    val stored = saved.optJSONObject("settings") ?: return
    stored.keys().forEach { key -> stored.opt(key)?.let { settings[key] = it } }
}

private val researchSettingLabels = listOf(
    "depth" to "How thorough", "chapterDepth" to "Report detail", "reportLength" to "Report detail",
    "outputLanguage" to "Report language", "languages" to "Source languages", "recency" to "Sources from",
    "searchQuality" to "Source search", "writingStyle" to "Writing style",
)

/**
 * What DeepWater changed underneath the person, in words. [sentPillars] and [sentSettings] are what their
 * own action carried, which is theirs and not DeepWater's change.
 */
internal fun researchChanged(
    t: PageCopy, previous: JSONObject, next: JSONObject, sentPillars: List<String>?, sentSettings: Map<String, Any>,
): List<String> {
    val changed = mutableListOf<String>()
    if ((sentPillars ?: previous.researchStrings("pillars")) != next.researchStrings("pillars")) {
        changed += t("the pillars")
    }
    val before = previous.obj("settings")
    val after = next.obj("settings")
    researchSettingLabels.forEach { (key, label) ->
        val was = sentSettings[key]?.takeIf { it !== JSONObject.NULL } ?: before.opt(key)
        if (was?.toString() == after.opt(key)?.toString()) return@forEach
        val word = t(label).lowercase(t.locale)
        if (word !in changed) changed += word
    }
    return changed
}

/** Keeps the edits that still change something in [brief]. */
internal fun BriefEdits.rebase(brief: JSONObject) {
    if (pillars != null && cleaned(brief) == brief.researchStrings("pillars")) pillars = null
    val locked = brief.researchStrings("lockedSettings")
    val server = brief.obj("settings")
    settings.keys.toList().forEach { key ->
        val value = settings[key]
        val matters = if (value === JSONObject.NULL) key in locked
        else key !in locked || server.opt(key)?.toString() != value?.toString()
        if (!matters) settings.remove(key)
    }
}
