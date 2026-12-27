package works.nessie.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONObject
import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone

internal class OutboxQueueState {
    var rows by mutableStateOf<List<JSONObject>>(emptyList())
    var summary by mutableStateOf<JSONObject?>(null)
    var cursor by mutableStateOf("")
    /** The server stops at 500; the list says so instead of looking complete. */
    var truncated by mutableStateOf(false)
    var loaded by mutableStateOf(false)
    var loading by mutableStateOf(false)
    var failed by mutableStateOf(false)
}

/**
 * Retains loaded Outbox queue data per (session scope, filter query) so going
 * Back from detail never wipes the list or triggers a full-screen spinner, and
 * single-item edits/seen/sends animate in place.
 */
internal object OutboxStore {
    private val states = LinkedHashMap<String, OutboxQueueState>()
    private const val MAX_ENTRIES = 4
    private var sentTo: Pair<String, String>? = null

    /** Whom the last message went to, for the next one to say once. */
    @Synchronized
    fun sent(route: PageRoute, name: String) { sentTo = key(route, "") to name }

    @Synchronized
    fun takeSent(route: PageRoute): String =
        sentTo?.takeIf { it.first == key(route, "") }?.second.orEmpty().also { sentTo = null }

    private fun key(route: PageRoute, queuePath: String): String =
        route.preferenceKey(route.generation + "|" + queuePath)

    @Synchronized
    fun state(route: PageRoute, queuePath: String): OutboxQueueState {
        val k = key(route, queuePath)
        states[k]?.let { return it }
        while (states.size >= MAX_ENTRIES) {
            states.remove(states.keys.first())
        }
        return OutboxQueueState().also { states[k] = it }
    }

    @Synchronized
    fun markSeen(route: PageRoute, queuePath: String, id: String, contentVersion: Int) {
        val bucket = states[key(route, queuePath)] ?: return
        val index = bucket.rows.indexOfFirst { it.id == id }
        if (index < 0) return
        val current = bucket.rows[index]
        if (current.optInt("contentVersion", 1) > contentVersion || current.optBoolean("seen")) return
        val updated = JSONObject(current.toString()).put("seen", true)
        bucket.rows = bucket.rows.toMutableList().apply { set(index, updated) }
    }

    @Synchronized
    fun applyUpdated(
        route: PageRoute,
        queuePath: String,
        updated: JSONObject,
        filters: List<Pair<String, String>>,
    ) {
        val bucket = states[key(route, queuePath)] ?: return
        val id = updated.id
        if (id.isEmpty()) return
        val index = bucket.rows.indexOfFirst { it.id == id }
        if (index < 0) return
        if (matchesFilters(updated, filters)) {
            bucket.rows = bucket.rows.toMutableList().apply { set(index, updated) }
        } else {
            bucket.rows = bucket.rows.filterNot { it.id == id }
        }
    }

    @Synchronized
    fun remove(route: PageRoute, queuePath: String, id: String) {
        val bucket = states[key(route, queuePath)] ?: return
        if (bucket.rows.none { it.id == id }) return
        bucket.rows = bucket.rows.filterNot { it.id == id }
    }

    @Synchronized
    fun trimMemory() {
        states.clear()
    }

    @Synchronized
    fun clear() {
        states.clear()
    }

    private fun matchesFilters(item: JSONObject, filters: List<Pair<String, String>>): Boolean {
        val map = filters.toMap()
        val status = item.text("status")
        val effectiveView = if (status == "sending") "sent" else status
        val view = map["view"].orEmpty()
        if (view.isNotEmpty() && effectiveView != view) return false
        if (map["unsent"] == "true" && status !in listOf("to_review", "scheduled", "with_agent")) return false
        val lifecycle = map["lifecycle"].orEmpty()
        if (lifecycle.isNotEmpty() && (status == "skipped" || item.text("lifecycle") != lifecycle)) return false
        val request = map["request"].orEmpty()
        if (request.isNotEmpty() && item.text("requestId") != request) return false
        return true
    }
}

internal fun outboxHasTracking(item: JSONObject): Boolean {
    if (item.text("channel") != "email") return false
    val status = item.text("status")
    if (status == "sent" || status == "sending") return item.optBoolean("pixelIssued", false)
    val allowed = !item.has("trackingAllowed") || item.optBoolean("trackingAllowed", true)
    val message = item.obj("message")
    val enabled = !message.has("trackOpens") || message.optBoolean("trackOpens", true)
    return allowed && enabled
}

internal fun outboxIsRewriting(item: JSONObject): Boolean = item.text("status") == "with_agent"

internal fun outboxSendAllVersions(
    rows: List<JSONObject>, hasEdit: (String) -> Boolean = { false },
): List<Pair<String, Int>> =
    rows.asSequence().filter { !hasEdit(it.id) && outboxCanQuickSend(it) }.take(500)
        .map { it.id to it.getInt("revision") }.toList()

internal fun outboxCanQuickSend(item: JSONObject): Boolean {
    val status = item.text("status")
    if (status != "to_review" && status != "scheduled") return false
    if (!item.optBoolean("canChange") || !item.optBoolean("canSend") || !item.isNull("staleFollowupConversationId")) {
        return false
    }
    val message = item.obj("message")
    if (message.text("body").isBlank()) return false
    if (item.text("channel") == "email" && message.text("subject").isBlank()) return false
    return true
}

internal fun outboxCanQuickSkip(item: JSONObject): Boolean =
    item.text("status") == "to_review" && item.optBoolean("canChange")

internal fun outboxActiveFilterCount(
    mine: Boolean,
    request: String,
    delivery: String,
    lifecycle: String,
): Int = (if (mine) 1 else 0) +
    (if (request.isNotEmpty()) 1 else 0) +
    (if (delivery.isNotEmpty()) 1 else 0) +
    (if (lifecycle.isNotEmpty()) 1 else 0)

private val imgRegex = Regex("!\\[[^]]*]\\([^)]*\\)")
private val linkRegex = Regex("\\[([^]]+)]\\([^)]*\\)")
private val mdCharsRegex = Regex("[*_~`>#]+")
private val wsRegex = Regex("\\s+")

internal fun outboxPlainPreview(markdown: String): String = markdown
    .replace(imgRegex, "")
    .replace(linkRegex, "$1")
    .replace(mdCharsRegex, "")
    .replace(wsRegex, " ")
    .trim()

internal fun outboxScheduledLabel(item: JSONObject, locale: Locale): String? {
    if (item.text("status") != "scheduled") return null
    val raw = item.obj("scheduled").text("at")
    if (raw.isEmpty()) return null
    val parsed = parseOutboxIso(raw) ?: return null
    val nowCal = Calendar.getInstance()
    val targetCal = Calendar.getInstance().apply { time = parsed }
    val sameDay = nowCal.get(Calendar.YEAR) == targetCal.get(Calendar.YEAR) &&
        nowCal.get(Calendar.DAY_OF_YEAR) == targetCal.get(Calendar.DAY_OF_YEAR)
    return if (sameDay) {
        DateFormat.getTimeInstance(DateFormat.SHORT, locale).format(parsed)
    } else {
        DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT, locale).format(parsed)
    }
}

private fun parseOutboxIso(raw: String): Date? {
    for (pattern in listOf("yyyy-MM-dd'T'HH:mm:ss.SSSX", "yyyy-MM-dd'T'HH:mm:ssX")) {
        runCatching {
            val fmt = SimpleDateFormat(pattern, Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }
            return fmt.parse(raw)
        }
    }
    return null
}
