package works.nessie.chat

import android.content.SharedPreferences
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*
import java.text.Collator
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

internal data class DevLocalThread(val machine: JSONObject, val thread: JSONObject) {
    val target get() = "/dev/t3/${segment(machine.text("executorId"))}/${segment(thread.id)}"
    val title get() = thread.text("title")
    val status get() = thread.text("status").ifEmpty { if (thread.optBoolean("running")) "working" else "ready" }
    val needsYou get() = status in setOf("approval", "input", "action", "request")
    val activity get() = thread.text("activityAt").ifEmpty { thread.text("updatedAt") }
    val snoozedUntil get() = devInstant(thread.text("snoozedUntil"))?.takeIf { it.isAfter(Instant.now()) }
    private fun marked(flag: String, stamp: String) =
        if (thread.has(flag)) thread.optBoolean(flag)
        else thread.text(stamp).isNotEmpty() || thread.text("section") == flag

    /** The same order of tests as the web's shelves. */
    val section: String get() = when {
        thread.optBoolean("archived") || thread.text("archivedAt").isNotEmpty() ||
            thread.text("section") == "archived" -> "archived"
        snoozedUntil != null -> "snoozed"
        marked("settled", "settledAt") -> "settled"
        marked("pinned", "pinnedAt") -> "pinned"
        thread.optBoolean("running") || thread.text("section") == "working" ||
            status in setOf("working", "preparing", "waiting") -> "working"
        else -> "active"
    }
    val open get() = section in setOf("pinned", "active", "working")
    val groupKey: String get() {
        val group = thread.obj("group")
        return if (group.id.isNotEmpty()) "id:${group.id}"
        else group.text("name").let { if (it.isEmpty()) "" else "name:${it.lowercase()}" }
    }
}

/** Pinned first, then active, then working; then the order the person set, then the newest activity. */
private val devOpenRanks = mapOf("pinned" to 0, "active" to 1, "working" to 2)
private val devOpenOrder = Comparator<DevLocalThread> { left, right ->
    val leftSection = left.section
    val rightSection = right.section
    val rank = (devOpenRanks[leftSection] ?: 3).compareTo(devOpenRanks[rightSection] ?: 3)
    val pinned = if (leftSection == "pinned" && rightSection == "pinned") {
        right.thread.text("pinnedAt").compareTo(left.thread.text("pinnedAt"))
    } else 0
    val first = left.thread.text("activeOrderKey")
    val second = right.thread.text("activeOrderKey")
    val set = if (first == second) 0 else if (second.isEmpty()) -1 else if (first.isEmpty()) 1
    else first.compareTo(second)
    when {
        rank != 0 -> rank
        pinned != 0 -> pinned
        set != 0 -> set
        left.activity != right.activity -> right.activity.compareTo(left.activity)
        else -> right.thread.text("updatedAt").compareTo(left.thread.text("updatedAt"))
    }
}

/** Every computer's last known T3 list. A computer that is not answering keeps the one it sent. */
@Composable
internal fun devT3Lists(session: PageSession, machine: String?, actions: PageActions): Read<JSONObject> {
    val path = cardQuery(DEV_T3_LISTS, "executorId" to machine.orEmpty())
    var revision by remember(session.route.owner) { mutableIntStateOf(0) }
    val read = devSnapshotRead(session, path, actions.version + revision) {
        val etag = DevSnapshots.etagFor(session, path)
        val cached = DevSnapshots.cachedSync(session, path)
        if (etag != null && cached != null) session.pageConditional(path, etag) ?: cached
        else session.pageConditional(path, null) ?: session.page(path)
    }
    // The Work feed already refreshes these rows. Poll faster only until the first snapshot arrives.
    val waiting = read.value?.rows("data").orEmpty().any {
        it.optBoolean("enabled") && !it.optBoolean("serviceOnly") && it.optBoolean("available") &&
            (it.isNull("snapshot") || it.optBoolean("refreshing"))
    }
    if (waiting) RefreshVisiblePage(session, read.loading, 3_000L) { revision++ }
    return read
}

internal fun devT3Threads(lists: JSONObject?): List<DevLocalThread> = lists?.rows("data").orEmpty().filter {
    it.optBoolean("enabled") && !it.optBoolean("serviceOnly") && it.text("executorId").isNotBlank()
}.flatMap { machine ->
    val environment = machine.obj("snapshot").text("environmentId")
    machine.obj("snapshot").rows("rows").filter { it.id.isNotBlank() }
        .map { "$environment/${it.id}" to DevLocalThread(machine, it) }
}.sortedByDescending { it.second.thread.text("updatedAt") }.distinctBy { it.first }.map { it.second }

/** Why there is no row to show, most useful reason first. */
private fun devT3Empty(lists: List<JSONObject>): String {
    val shown = lists.filter { it.optBoolean("enabled") && !it.optBoolean("serviceOnly") }
    val answering = shown.filter { it.optBoolean("available") }
    return when {
        shown.isEmpty() -> if (lists.any { it.optBoolean("enabled") }) "executors.localT3.serviceOnly" else "nav.t3Off"
        answering.any { it.isNull("snapshot") } -> "executors.localT3.waiting"
        answering.isEmpty() -> "executors.localT3.paused"
        else -> "executors.localT3.empty"
    }
}

private class DevShelf(
    val id: String, val title: String?, val rows: List<DevLocalThread>, val startsOpen: Boolean = true,
    val slim: Boolean = false, val inGroup: Boolean = false,
) {
    /** A group, or the sessions beside the groups. Its fold is remembered, and a closed one still shows who waits. */
    val folds get() = inGroup || id == "loose"
}

/** The groups this person folded on this device, by their ids. */
private class DevClosedGroups(private val store: SharedPreferences, private val key: String) {
    private var closed by mutableStateOf(store.getString(key, null).orEmpty().split('\n').filter(String::isNotEmpty))

    fun isOpen(id: String) = id !in closed

    fun set(id: String, open: Boolean) {
        // Groups come and go with projects. The oldest choices leave first.
        closed = (closed - id + if (open) emptyList() else listOf(id)).takeLast(200)
        store.edit().putString(key, closed.joinToString("\n")).apply()
    }
}

private fun devShelves(session: PageSession, threads: List<DevLocalThread>): List<DevShelf> {
    val open = threads.filter { it.open }
    val collator = Collator.getInstance(session.copy.locale)
    val grouped = open.filter { it.groupKey.isNotEmpty() }.groupBy { it.groupKey }.map { (key, rows) ->
        DevShelf(key, rows.first().thread.obj("group").text("name"), rows.sortedWith(devOpenOrder), inGroup = true)
    }.sortedWith(Comparator { left, right ->
        val waiting = right.rows.any { it.needsYou }.compareTo(left.rows.any { it.needsYou })
        if (waiting != 0) waiting else collator.compare(left.title.orEmpty(), right.title.orEmpty())
    })
    val result = grouped.toMutableList()
    if (grouped.isEmpty()) {
        result.add(DevShelf("active", null, open.filter { it.section != "working" }.sortedWith(devOpenOrder)))
        result.add(DevShelf("working", session.dev("t3Session.shelves.working"),
            open.filter { it.section == "working" }.sortedByDescending { it.activity }))
    } else result.add(DevShelf("loose", session.dev("t3Organize.noGroup"),
        open.filter { it.groupKey.isEmpty() }.sortedWith(devOpenOrder)))
    val snoozed = threads.filter { it.section == "snoozed" }
    result.add(DevShelf("snoozed", session.dev("t3Session.shelves.snoozed"),
        snoozed.sortedBy { it.thread.text("snoozedUntil") }, startsOpen = false))
    result.add(DevShelf("settled", session.dev("sections.settled"),
        threads.filter { it.section == "settled" }
            .sortedByDescending { it.thread.text("settledAt").ifEmpty { it.activity } },
        startsOpen = open.isEmpty() && snoozed.isEmpty(), slim = true))
    result.add(DevShelf("archived", session.dev("t3Organize.archived"),
        threads.filter { it.section == "archived" }
            .sortedByDescending { it.thread.text("archivedAt").ifEmpty { it.thread.text("updatedAt") } },
        startsOpen = false, slim = true))
    return result.filter { it.rows.isNotEmpty() }
}

@Composable
internal fun DevT3Sessions(session: PageSession, machine: String?, actions: PageActions) =
    DevT3Rows(session, devT3Lists(session, machine, actions), actions, machine)

/** Turning T3 sessions on, its projects and the retained import live on the computer's Admin page. */
@Composable
private fun DevT3Doorway(session: PageSession, lists: List<JSONObject>, machine: String?, empty: Boolean) {
    val more = lists.any { it.optBoolean("enabled") && it.obj("snapshot").optBoolean("more") }
    if (machine == null && !empty && !more) return
    if (more) CardText(session.dev("executors.localT3.more"))
    val target = machine?.let { "/admin/computers/${segment(it)}?tab=sessions" } ?: "/admin/computers/sessions"
    val own = lists.find { it.text("executorId") == machine }
    if (own != null && !own.optBoolean("enabled")) NessieButton(
        session.dev("executors.localT3.show"), onClick = { session.open(target) },
        variant = NessieButtonVariant.Plain)
    NessieButton(session.dev("executors.retainedImport.discover"), onClick = { session.open(target) },
        variant = NessieButtonVariant.Plain)
}

@Composable
internal fun DevT3Rows(
    session: PageSession, read: Read<JSONObject>, actions: PageActions, machine: String? = null,
) {
    if (read.failed) NessieErrorState(session.dev("work.loadError"), onRetry = actions::refresh,
        layout = NessieStateLayout.Inline)
    if (read.loading && read.value == null) NessieSpinner(label = session.copy("Loading…"))
    val threads = remember(read.value) { devT3Threads(read.value) }
    if (threads.isEmpty()) read.value?.let {
        val lists = it.rows("data")
        val reason = if (machine != null && lists.isEmpty()) "executors.localT3.empty" else devT3Empty(lists)
        NessieText(session.dev(reason), Modifier.padding(horizontal = NessieSpace.s16),
            color = NessieColorRole.InkMuted)
    }
    read.value?.let { DevT3Doorway(session, it.rows("data"), machine, threads.isEmpty()) }
    val groups = remember(read.value) { devKnownGroups(read.value?.rows("data").orEmpty()) }
    val context = LocalContext.current
    val closed = remember(session.route.user) {
        DevClosedGroups(PersonStore.preferences(context, PersonPreferences.DevReports),
            PersonStore.key(session.route, "t3-closed-groups"))
    }
    devShelves(session, threads).forEach { shelf ->
        key(shelf.id) {
            var expanded by remember { mutableStateOf<Boolean?>(null) }
            var limit by remember { mutableIntStateOf(15) }
            val rows: @Composable (List<DevLocalThread>) -> Unit = { shown ->
                NessieSection {
                    shown.forEach { thread ->
                        key(thread.target) { DevT3Row(session, thread, shelf, groups, actions) }
                    }
                }
            }
            val list: @Composable () -> Unit = {
                val shown = shelf.rows.take(limit)
                rows(shown)
                if (shown.size < shelf.rows.size) NessieButton(
                    session.dev("t3Session.shelves.showMore", "count" to minOf(15, shelf.rows.size - limit)),
                    onClick = { limit += 15 })
            }
            val title = shelf.title
            if (title == null) list() else {
                val open = if (shelf.folds) closed.isOpen(shelf.id) else expanded ?: shelf.startsOpen
                val waiting = shelf.rows.filter { it.needsYou }
                NessieDisclosure(title, open, { if (shelf.folds) closed.set(shelf.id, it) else expanded = it },
                    detail = devDetails(
                        shelf.rows.size.toString(),
                        if (!open && waiting.isNotEmpty()) session.devCount("t3Organize.needsYou", waiting.size) else "",
                    )) { list() }
                if (!open && shelf.folds && waiting.isNotEmpty()) rows(waiting)
            }
        }
    }
}

private fun devWorking(started: Instant?): String {
    if (started == null) return ""
    val seconds = Duration.between(started, Instant.now()).seconds.coerceAtLeast(0)
    val minutes = seconds / 60
    return when {
        seconds < 60 -> "${seconds}s"
        minutes < 60 -> "${minutes}m"
        minutes % 60 == 0L -> "${minutes / 60}h"
        else -> "${minutes / 60}h ${minutes % 60}m"
    }
}

internal fun devStatusTone(status: String) = when (status) {
    "approval", "request", "limited" -> NessieTone.Warning
    "input", "action" -> NessieTone.Accent
    "preparing", "working", "woke" -> NessieTone.Info
    "failed" -> NessieTone.Danger
    "done" -> NessieTone.Success
    "waiting" -> NessieTone.Neutral
    else -> null
}

internal fun devT3Status(session: PageSession, thread: JSONObject): String {
    val status = thread.text("status").ifEmpty { if (thread.optBoolean("running")) "working" else "ready" }
    if (devStatusTone(status) == null) return ""
    return listOf(
        session.dev("t3Session.status.$status"),
        if (status == "working") devWorking(devInstant(thread.text("workingStartedAt"))) else "",
    ).filter(String::isNotEmpty).joinToString(" ")
}

/** "Until Mon 09:00" for a snoozed session, the full date a week or more away. */
private fun devWake(session: PageSession, wake: Instant): String {
    val far = Duration.between(Instant.now(), wake).toDays() >= 7
    val shown = DateTimeFormatter.ofPattern(if (far) "d MMM yyyy HH:mm" else "EEE HH:mm", session.copy.locale)
        .format(wake.atZone(ZoneId.systemDefault()))
    return session.dev("t3Organize.until", "when" to shown)
}

@Composable
private fun DevT3Row(
    session: PageSession, item: DevLocalThread, shelf: DevShelf, groups: List<JSONObject>, actions: PageActions,
) {
    val thread = item.thread
    val computer = item.machine.text("label")
    val title = item.title.ifBlank { session.dev("executors.localT3.untitled") }
    val group = if (shelf.inGroup) "" else thread.obj("group").text("name")
    val pinned = if (thread.optBoolean("pinned") || thread.text("pinnedAt").isNotEmpty()) {
        session.dev("t3Organize.pinned")
    } else ""
    val pulls = thread.optInt("pullRequestCount")
    val icon = thread.obj("projectIcon")
    val glyph = icon.text("emoji").ifEmpty { icon.text("text") }.ifEmpty { thread.text("projectMonogram") }
    val color = if (icon.text("kind") == "emoji") null else icon.text("color").ifEmpty { thread.text("projectColor") }
    val wake = item.snoozedUntil
    val status = if (shelf.slim || wake != null) "" else devT3Status(session, thread)
    Row(Modifier.fillMaxWidth().padding(horizontal = NessieSpace.s12), verticalAlignment = Alignment.CenterVertically) {
        NessiePressable({ session.open(item.target) }, Modifier.weight(1f)) {
            DevT3ThreadLabel(title, thread.text("projectTitle"), glyph, color, devDetails(computer, group),
                thread.text("provider"), wake?.let { devWake(session, it) } ?: devInstant(item.activity)?.let {
                    android.text.format.DateUtils.getRelativeTimeSpanString(it.toEpochMilli(), System.currentTimeMillis(),
                        android.text.format.DateUtils.MINUTE_IN_MILLIS,
                        android.text.format.DateUtils.FORMAT_ABBREV_RELATIVE).toString()
                }.orEmpty(),
                status, item.status, if (pulls > 0) pulls.toString() else "", pinned, item.needsYou)
        }
        if (thread.optBoolean("canOrganize")) DevOrganizeMenu(
            session, DevOrganizeSubject.thread(item.machine.text("executorId"), thread, computer, title),
            actions, groups, moved = actions::refresh)
    }
}
