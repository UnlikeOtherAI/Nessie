package works.nessie.progress

import org.json.JSONException
import org.json.JSONObject

/**
 * How the work stands. A word this app does not know yet comes from a newer server, and the work is still going on.
 */
internal enum class LiveProgressState {
    WORKING, WAITING, DONE, FAILED, STOPPED;

    companion object {
        fun of(word: String): LiveProgressState = entries.firstOrNull { it.name.equals(word, true) } ?: WORKING
    }
}

/** The state of one piece of work: `LiveProgressContentSchema` of `packages/schemas/src/live-progress.ts`. */
internal data class LiveProgressContent(
    val state: LiveProgressState,
    /** What [done] and [total] count, else steps. */
    val countsTickets: Boolean,
    val title: String?,
    val detail: String?,
    /** The built-in board column [detail] names, which the phone translates. */
    val detailKey: String?,
    val done: Int,
    val total: Int,
    val fraction: Double,
    val stepDone: Int?,
    val stepTotal: Int?,
    val stepUnit: String?,
    val changedAtMs: Long,
) {
    /** `3/7`, or null when there is nothing to count. */
    val count: String? get() = if (total > 0) "$done/$total" else null

    /** What the current step counts itself: `37/61 invoices`. */
    val stepCount: String?
        get() = stepDone?.let { done -> listOfNotNull(stepTotal?.let { "$done/$it" } ?: "$done", stepUnit) }
            ?.joinToString(" ")
}

/** One `live_progress` message, as `worker/src/control/live-progress/delivery.ts` sends it. */
internal data class LiveProgressMessage(
    val id: String,
    /** Speaks for this one progress on this one phone. */
    val key: String,
    val agentName: String,
    /** Where the work was asked for: what a tap opens. */
    val path: String,
    val revision: Long,
    val ended: Boolean,
    /** Ended, and nothing of it stays on the phone. */
    val removed: Boolean,
    val content: LiveProgressContent,
) {
    companion object {
        private const val KIND = "live_progress"

        fun isOne(data: Map<String, String>): Boolean = data["kind"] == KIND

        /** Null for one this app cannot read. */
        fun of(data: Map<String, String>): LiveProgressMessage? {
            return try {
                LiveProgressMessage(
                    id = data["id"] ?: return null,
                    key = data["key"] ?: return null,
                    agentName = data["agentName"] ?: return null,
                    path = data["path"] ?: return null,
                    revision = data["revision"]?.toLongOrNull() ?: return null,
                    ended = data["ended"] == "true",
                    removed = data["removed"] == "true",
                    content = content(JSONObject(data["content"] ?: return null)),
                )
            } catch (_: JSONException) {
                null
            }
        }

        private fun content(json: JSONObject) = LiveProgressContent(
            state = LiveProgressState.of(json.getString("state")),
            countsTickets = json.getString("parts") == "tickets",
            title = json.text("title"),
            detail = json.text("detail"),
            detailKey = json.text("detailKey"),
            done = json.getInt("done"),
            total = json.getInt("total"),
            fraction = json.getDouble("fraction").coerceIn(0.0, 1.0),
            stepDone = json.number("stepDone"),
            stepTotal = json.number("stepTotal"),
            stepUnit = json.text("stepUnit"),
            changedAtMs = json.getLong("changedAt") * 1000,
        )

        private fun JSONObject.text(name: String): String? = if (isNull(name)) null else getString(name)
        private fun JSONObject.number(name: String): Int? = if (isNull(name)) null else getInt(name)
    }
}
