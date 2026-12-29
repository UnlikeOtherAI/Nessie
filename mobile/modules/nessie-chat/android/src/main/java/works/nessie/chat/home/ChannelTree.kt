package works.nessie.chat

import android.text.format.DateUtils
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** An agent row that can hold the agent's conversations under it (Tree navigation). */
internal data class TreeHost(val agent: String, val channel: String, val name: String)

/** Ongoing and the chats each page on their own. */
internal data class TreeHalf(
    val rows: List<JSONObject> = emptyList(), val cursor: String? = null, val depth: Int = 0,
    val loading: Boolean = false, val failed: Boolean = false, val retryMore: Boolean = false,
) {
    val pending get() = depth == 0 && !failed

    /** Failed before it ever answered, so what it holds is unknown. */
    val unknown get() = depth == 0 && failed

    fun afterFailure(error: Exception, appending: Boolean): TreeHalf =
        if (error.refusalStatus in listOf(401, 403, 404)) TreeHalf(failed = true)
        else copy(loading = false, failed = true, retryMore = appending || retryMore)

    val retryRefresh get() = failed && !retryMore
}

private const val TWO_DAYS = 2L * 24 * 60 * 60 * 1000

/**
 * One open list, by the rules of the web's `SidebarConversationsBranch`. It is made when the row
 * opens and dropped, with what was pressed to reveal, when it closes.
 */
internal class TreeBranch(val host: TreeHost) {
    var chats by mutableStateOf(TreeHalf())
    var ongoing by mutableStateOf(TreeHalf())
    /** "The last two days" is measured from when the list was opened. */
    private val openedAt = System.currentTimeMillis()
    var revealed by mutableStateOf<Int?>(null)
    var ongoingExpanded by mutableStateOf(false)
    /** The conversation on screen while the server's pages leave it out. */
    var standing by mutableStateOf<JSONObject?>(null)
    var starting by mutableStateOf(false)
    var startFailed by mutableStateOf(false)

    private val standingOngoing get() = standing?.obj("source")?.text("kind")?.isNotEmpty() == true
    val chatRows: List<JSONObject> get() = if (chats.unknown) emptyList()
        else listOfNotNull(standing.takeUnless { standingOngoing }) + chats.rows
    val ongoingRows: List<JSONObject> get() = if (ongoing.unknown) emptyList()
        else listOfNotNull(standing.takeIf { standingOngoing }) + ongoing.rows

    /** Those active within two days, never fewer than three rows nor more than fifteen. */
    val chatLimit: Int get() = revealed ?: chatRows.takeWhile { row ->
        val at = parseTime(row.text("lastActivityAt").ifEmpty { row.text("createdAt") })?.time
        at != null && at >= openedAt - TWO_DAYS
    }.size.coerceIn(3, 15)
    val shownChats get() = chatRows.take(chatLimit)
    val moreChats get() = chatRows.size > chatLimit || chats.cursor != null

    /** The first five, and further when the conversation on screen is further down. */
    fun shownOngoing(active: String): List<JSONObject> = if (ongoingExpanded) ongoingRows else
        ongoingRows.take(maxOf(5, ongoingRows.indexOfFirst { it.id == active } + 1))

    val pending get() = chats.pending && ongoing.pending
    val failed get() = chats.unknown && ongoing.unknown

    /** Both halves answered and neither holds or will bring a row. */
    val nothingYet get() = listOf(chats, ongoing).all { !it.pending && !it.unknown && it.cursor == null } &&
        chatRows.isEmpty() && ongoingRows.isEmpty()
}

private suspend fun PageSession.summaries(host: TreeHost, bound: String, cursor: String?):
    Pair<List<JSONObject>, String?> {
    val result = page(conversationQuery("/api/v1/agents/${segment(host.agent)}/conversation-summaries",
        "channelId" to host.channel, "limit" to "15", "bound" to bound, "cursor" to cursor.orEmpty()))
    val meta = result.obj("meta")
    val next = meta.text("nextCursor").takeIf { meta.optBoolean("hasMore") && it.isNotEmpty() }
    return result.rows("data") to next
}

/** Read a half again as deep as it has been paged. */
private suspend fun PageSession.reread(half: TreeHalf, host: TreeHost, bound: String): TreeHalf = try {
    val rows = mutableListOf<JSONObject>()
    var cursor: String? = null
    var depth = 0
    do {
        val (more, next) = summaries(host, bound, cursor)
        rows += more.filter { row -> rows.none { it.id == row.id } }
        cursor = next
        depth++
    } while (cursor != null && depth < half.depth)
    val olderFailed = half.retryMore && cursor != null && cursor == half.cursor
    TreeHalf(rows, cursor, depth, failed = olderFailed, retryMore = olderFailed)
} catch (cancel: CancellationException) { throw cancel }
catch (error: Exception) { half.afterFailure(error, appending = false) }

private suspend fun PageSession.readMore(half: TreeHalf, host: TreeHost, bound: String): TreeHalf = try {
    val (more, next) = summaries(host, bound, half.cursor)
    TreeHalf(half.rows + more.filter { row -> half.rows.none { it.id == row.id } }, next, half.depth + 1)
} catch (cancel: CancellationException) { throw cancel }
catch (error: Exception) { half.afterFailure(error, appending = true) }

/**
 * The conversation on screen is listed even before anything has been said in it, and one in
 * Ongoing even when its page has not been read yet.
 */
private suspend fun PageSession.standing(branch: TreeBranch, thread: String): JSONObject? {
    if (thread.isEmpty() || branch.chats.pending || branch.ongoing.pending ||
        (branch.chats.rows + branch.ongoing.rows).any { it.id == thread }) return null
    val record = homeOptional { get("/api/v1/agents/threads/${segment(thread)}/conversation") } ?: return null
    val bound = record.obj("source").text("kind").isNotEmpty()
    return record.takeIf {
        it.id == thread && !it.optBoolean("isGeneral") && it.text("agentId") == branch.host.agent &&
            it.isNull("ticket") && it.isNull("document") && (it.isNull("lastActivityAt") || bound) &&
            it.obj("channel").id == branch.host.channel
    }
}

/** The open conversation in this room, from the address on screen. */
internal fun PageSession.treeThread(channel: String): String {
    val parts = uri.pathSegments
    return if (parts.size == 4 && parts[0] == "channels" && parts[1] == channel && parts[2] == "threads") parts[3]
    else ""
}

@Composable
internal fun ChannelTree(session: PageSession, branch: TreeBranch, version: Int, focus: Boolean) {
    val copy = session.copy
    val host = branch.host
    val scope = rememberCoroutineScope()
    var retry by remember(branch) { mutableIntStateOf(0) }
    var menu by remember(branch) { mutableStateOf<JSONObject?>(null) }
    val thread = session.treeThread(host.channel)
    fun word(key: String) = copy.text("ChannelsTree", key, "name" to host.name)

    LaunchedEffect(branch, version, retry, thread) {
        // An older-page read may already have replaced or revoked this half.
        val chats = branch.chats
        if (!chats.loading) {
            val fresh = session.reread(chats, host, "exclude")
            if (branch.chats == chats) branch.chats = fresh
        }
        val ongoing = branch.ongoing
        if (!ongoing.loading) {
            val fresh = session.reread(ongoing, host, "only")
            if (branch.ongoing == ongoing) branch.ongoing = fresh
        }
        branch.standing = session.standing(branch, thread)
        // A failed list stays open and is asked for again without a press.
        if (branch.chats.retryRefresh || branch.ongoing.retryRefresh) {
            delay(30_000)
            retry++
        }
    }

    fun start() {
        if (branch.starting) return
        // With nothing said yet, the agent's home and its suggestions are the way in.
        if (branch.nothingYet) {
            val home = "/channels/" + segment(host.channel)
            if (session.uri.path != home) session.open(home)
            return
        }
        branch.starting = true
        branch.startFailed = false
        scope.launch {
            try {
                val result = session.post("/api/v1/agents/${segment(host.agent)}/conversations",
                    JSONObject().put("channelId", host.channel)).obj("conversation")
                val room = result.obj("channel").id
                check(result.id.isNotEmpty() && room.isNotEmpty())
                ConversationArrival.expect(result.id)
                session.open("/channels/${segment(room)}/threads/${segment(result.id)}")
                retry++
            } catch (cancel: CancellationException) { throw cancel }
            catch (_: Exception) { branch.startFailed = true }
            finally { branch.starting = false }
        }
    }

    // Ten more than are shown now; a page is asked for when they reach past what is loaded.
    fun loadMore() {
        if (branch.chats.loading) return
        val loaded = branch.chatRows.size
        val target = minOf(branch.chatLimit, loaded) + 10
        branch.revealed = target
        if (target <= loaded || branch.chats.cursor == null) return
        val request = branch.chats.copy(loading = true, failed = false, retryMore = false)
        branch.chats = request
        scope.launch {
            val next = session.readMore(request, host, "exclude")
            if (branch.chats == request) branch.chats = next
        }
    }

    fun showMore() {
        if (branch.ongoing.loading) return
        val next = branch.ongoingExpanded || branch.ongoingRows.size <= branch.shownOngoing("").size
        branch.ongoingExpanded = true
        if (!next || branch.ongoing.cursor == null) return
        val request = branch.ongoing.copy(loading = true, failed = false, retryMore = false)
        branch.ongoing = request
        scope.launch {
            val nextPage = session.readMore(request, host, "only")
            if (branch.ongoing == request) branch.ongoing = nextPage
        }
    }

    Column(Modifier.fillMaxWidth().padding(start = NessieSpace.s16)) {
        NessieListRow(copy(if (branch.starting) "Starting…" else "New conversation"),
            leading = NessieRowLeading.Icon(NessieIconName.Plus), accessibilityLabel = word("agentTree.newWith"),
            onClick = ::start)
        if (branch.startFailed) NessieErrorState(word("agentTree.startFailed"), layout = NessieStateLayout.Inline)
        when {
            branch.pending -> NessieSpinner(label = copy("Loading…"))
            branch.failed -> NessieErrorState(word("agentTree.loadFailed"), layout = NessieStateLayout.Inline,
                onRetry = { retry++ })
            else -> {
                val nothingYet = branch.nothingYet
                if (nothingYet) NessieText(copy("No conversations yet"), Modifier.padding(NessieSpace.s12),
                    color = NessieColorRole.InkMuted)
                // A half still loading, or failed, says so where its rows would be.
                @Composable fun status(half: TreeHalf, more: () -> Unit) {
                    if (half.failed && !nothingYet) NessieErrorState(word("agentTree.loadFailed"),
                        layout = NessieStateLayout.Inline, onRetry = { if (half.retryMore) more() else retry++ })
                    if (half.pending) NessieSpinner(label = copy("Loading…"))
                }
                @Composable fun conversation(record: JSONObject, ongoing: Boolean) {
                    val unread = record.optInt("unreadCount")
                    val at = if (ongoing) parseTime(record.text("lastActivityAt"))?.time else null
                    val icon = if (ongoing) conversationSourceIcon(record.obj("source").text("kind")) else null
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        NessieListRow(conversationTitle(copy, record), Modifier.weight(1f),
                            meta = at?.let { DateUtils.getRelativeTimeSpanString(it).toString() },
                            leading = icon?.let { NessieRowLeading.Icon(it) },
                            isEmphasized = unread > 0 && !focus, isSelected = record.id == thread,
                            accessory = unread.takeIf { it > 0 && !focus }?.let { NessieRowAccessory.Badge(it) },
                            onClick = {
                                session.open("/channels/${segment(record.obj("channel").id)}" +
                                    "/threads/${segment(record.id)}")
                            })
                        if (unread > 0) NessieIconButton(NessieIconName.More,
                            copy("More") + " · " + conversationTitle(copy, record), { menu = record })
                    }
                }
                status(branch.ongoing, ::showMore)
                val ongoing = branch.shownOngoing(thread)
                if (ongoing.isNotEmpty() || branch.ongoing.cursor != null) {
                    NessieSectionHeader(copy("Ongoing"))
                    ongoing.forEach { conversation(it, true) }
                    if (!branch.ongoing.retryMore && (branch.ongoing.cursor != null ||
                        !branch.ongoingExpanded && branch.ongoingRows.size > ongoing.size)) {
                        NessieLink(copy(if (branch.ongoing.loading) "Loading…" else "Show more"), ::showMore)
                    }
                    if (branch.shownChats.isNotEmpty() || branch.chats.pending) NessieSectionHeader(copy("Chats"))
                }
                status(branch.chats, ::loadMore)
                branch.shownChats.forEach { conversation(it, false) }
                if (branch.moreChats && !branch.chats.retryMore) {
                    NessieLink(copy(if (branch.chats.loading) "Loading…" else "Load more"), ::loadMore)
                }
            }
        }
    }

    val record = menu ?: return
    NessieActions(conversationTitle(copy, record), true, { menu = null }, listOf(
        NessieMenuItem(copy("Mark all as read"), NessieIconName.MarkRead) {
            menu = null
            scope.launch {
                homeOptional {
                    session.page("/api/v1/messaging/channels/unread/read", JSONObject()
                        .put("channelIds", JSONArray().put(host.channel)).put("threadId", record.id))
                }
                retry++
            }
        }))
}
