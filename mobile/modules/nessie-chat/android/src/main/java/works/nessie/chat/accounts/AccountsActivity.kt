package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun ClientsAccountsActivity(session: PageSession, id: String, actions: PageActions) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val parts = session.uri.pathSegments
    val thread = segment(parts.getOrNull(5) ?: session.uri.getQueryParameter("thread").orEmpty())
    val root = segment(parts.getOrNull(7).orEmpty())
    val activity = "$clientsAccountsApi/$id/activity"
    val entry = "$clientsAccountsHome/$id/activity"
    val filters = listOf("cursor", "direction", "limit").map { it to session.uri.getQueryParameter(it).orEmpty() }
    if (thread.isEmpty()) {
        val read = readPage(session.route.address, actions.version) {
            session.page(clientMarketingQuery("$activity/threads", *filters.toTypedArray()))
        }
        // The web reads this list again every 15 seconds.
        RefreshVisiblePage(session, actions.busy != null, 15_000) { actions.refresh() }
        ClientMarketingScreen(session, label("agentLine.activity"), label("agents.error"), actions, read,
            keepDuringRefreshFailure = true) {
            val data = read.value ?: return@ClientMarketingScreen
            data.obj("data").text("label").takeIf { it.isNotEmpty() }?.let { PageNote(it) }
            val threads = data.obj("data").rows("threads")
            if (threads.isEmpty()) NessieEmptyState(label("activityHistory.noUpdates"))
            for (row in threads) ClientMarketingLink(row.text("title").ifEmpty { label("agentLine.activity") },
                accountsActivityDates(session, row)) {
                session.open(clientMarketingQuery("$entry/threads/${segment(row.id)}", *filters.toTypedArray()))
            }
            val meta = data.obj("meta")
            for ((direction, cursor, key) in listOf(Triple("backward", meta.text("prevCursor"), "previous"),
                Triple("forward", meta.text("nextCursor"), "next"))) {
                if (cursor.isNotEmpty()) PageButton(label("common.pagination.$key")) {
                    session.open(clientMarketingQuery(entry, "cursor" to cursor, "direction" to direction,
                        "limit" to session.uri.getQueryParameter("limit").orEmpty()))
                }
            }
        }
    } else AccountsActivityThread(session, id, thread, root, actions)
}

private fun accountsActivityDates(session: PageSession, row: JSONObject): String {
    fun label(key: String, vararg args: Pair<String, Any?>) =
        clientsAccountsCopy(session, "activityHistory.$key", *args)
    val updated = row.text("lastUpdateAt")
    val first = if (updated.isEmpty()) label("noUpdates") else label("updated", "date" to session.copy.date(updated))
    return first + " · " + label("started") + " " + session.copy.date(row.text("createdAt"))
}

/** What says a retained conversation reads differently now. Words being typed by a run do not. */
private val activityThreadEvents = setOf(
    "message.new", "message.reply", "message.reply.meta", "message.updated", "message.deleted",
    "message.disclosure.changed", "realtime.gap",
)

/** Follows the thread's stream and the person's, as an open conversation does; each change reads again. */
@Composable
private fun FollowActivityThread(session: PageSession, thread: String, changed: () -> Unit) {
    val visible = pageCanAcknowledge()
    val reload by rememberUpdatedState(changed)
    LaunchedEffect(session.route.owner, thread, LocalGrantRevision.current, visible) {
        if (!visible) return@LaunchedEffect
        val pending = Channel<Unit>(Channel.CONFLATED)
        val own = "/api/v1/messaging/threads/$thread/stream"
        for (path in listOf(own, "/api/v1/messaging/events/stream")) launch {
            var cursor = ""
            var backoff = 1_000L
            while (session.active()) {
                try {
                    session.events(path, cursor).collect { event ->
                        if (event.cursor.isNotEmpty()) cursor = event.cursor
                        if (event.name != "connected") backoff = 1_000L
                        if (event.name !in activityThreadEvents) return@collect
                        // The person's stream names every thread; only this one is read again.
                        val named = runCatching { JSONObject(event.data).text("threadId") }.getOrDefault("")
                        if (path == own || named.isEmpty() || segment(named) == thread) pending.trySend(Unit)
                    }
                } catch (cancelled: CancellationException) { throw cancelled }
                catch (error: PageFailure) { if (error.code == "HTTP_401") break }
                catch (_: Exception) { }
                delay(backoff)
                backoff = (backoff * 2).coerceAtMost(15_000L)
                // Something may have been said while the stream was down.
                pending.trySend(Unit)
            }
        }
        for (signal in pending) {
            delay(160)
            reload()
        }
    }
}

/** One retained conversation: the newest page is read again when the server says it changed. */
@Composable
private fun AccountsActivityThread(
    session: PageSession, id: String, thread: String, root: String, actions: PageActions,
) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val activity = "$clientsAccountsApi/$id/activity"
    val entry = "$clientsAccountsHome/$id/activity"
    val filters = listOf("cursor", "direction", "limit").map { it to session.uri.getQueryParameter(it).orEmpty() }
    val path = "/api/v1/messaging/threads/$thread/messages"
    var tick by remember(thread, root) { mutableStateOf(0) }
    var seen by remember(thread, root, actions.version) { mutableStateOf(emptyList<JSONObject>()) }
    var older by remember(thread, root, actions.version) { mutableStateOf<String?>(null) }
    val read = readPage(session.route.address, actions.version + tick) {
        val access = session.get(clientMarketingQuery(activity, "thread" to thread))
        require(segment(access.text("threadId")) == thread && access.obj("channel").opt("viewerCanPost") == false)
        session.ticketAccess(access.obj("channel").id, access.getString("threadId"))
        val parent = if (root.isNotEmpty()) session.get("$path/$root").obj("message") else null
        Triple(access.text("label"), parent, session.page(clientMarketingQuery(path, "rootMessageId" to root)))
    }
    FollowActivityThread(session, thread) { tick++ }
    ClientMarketingScreen(session, label("agentLine.activity"), label("agents.error"), actions, read,
        keepDuringRefreshFailure = true) {
        val (title, parent, result) = read.value ?: return@ClientMarketingScreen
        if (title.isNotEmpty()) PageNote(title)
        val messages = (result.rows("data") + seen).distinctBy { it.id }.sortedBy { it.text("createdAt") }
        // Keep what has been shown, so a newer page never leaves a hole behind it.
        SideEffect { if (messages.map { it.toString() } != seen.map { it.toString() }) seen = messages }
        val next = older ?: result.obj("meta").text("nextCursor")
        if (next.isNotEmpty()) PageButton(session.copy("Earlier messages"), actions.busy == null) {
            actions.submit("earlier", label("agents.error")) {
                val page = session.page(clientMarketingQuery(path, "rootMessageId" to root, "before" to next))
                seen = (seen + page.rows("data")).distinctBy { it.id }
                older = page.obj("meta").text("nextCursor")
            }
        }
        if (messages.isEmpty()) NessieEmptyState(label("activityHistory.noUpdates"))
        if (parent != null) ReadOnlyMessage(session, parent)
        for (message in messages) {
            key(message.id) {
                ReadOnlyMessage(session, message, if (root.isEmpty()) ({
                    session.open(clientMarketingQuery("$entry/threads/$thread/replies/${segment(message.id)}",
                        *filters.toTypedArray()))
                }) else null)
            }
        }
    }
}

@Composable
internal fun ClientsAccountSharePhone(session: PageSession, source: JSONObject, provider: String,
    actions: PageActions) {
    val team = session.route.teams.find { it.id == session.route.team } ?: return
    if (provider != "sms" && source.text("teamId") != session.route.team) return
    var open by remember(source.id) { mutableStateOf(false) }
    val values = arrayOf("address" to source.text("address"), "number" to source.text("address"),
        "team" to team.clientMarketingLabel())
    fun label(key: String) = clientsAccountsCopy(session, key, *values)
    PageButton(label("phoneShare.action"), actions.busy == null) { open = true }
    NessieConfirm(isPresented = open, title = label("audience.shareTitle"),
        message = listOf(label(if (provider == "sms") "phoneShare.sms" else "phoneShare.consequence"),
            label("phoneShare.private"), label("phoneShare.oneWay")).joinToString(" "),
        confirmTitle = label("phoneShare.action"), cancelTitle = label("common.cancel"),
        onDismiss = { open = false }, onConfirm = {
            actions.submitRecovering("share", { error ->
                label(when ((error as? PageFailure)?.detail?.text("code")) {
                    "SEND_IN_PROGRESS" -> "phoneShare.sending"
                    "TEAM_SMS_FUNDING_REQUIRED" -> "phoneShare.funding"
                    else -> "smsChannel.unavailable"
                })
            }) {
                val payload = clientMarketingBody("id" to source.id, "address" to source.text("address"),
                    "teamId" to team.id)
                if (provider == "sms") payload.put("revision", source.getInt("revision"))
                val result = session.post("$clientMarketingApi/$provider/share", payload)
                val id = segment(result.text("endpointId"))
                require(id.isNotEmpty())
                session.open("$clientsAccountsHome/$id")
            }
        })
}

@Composable
internal fun ClientsAccountsPersonalSms(session: PageSession, id: String, number: JSONObject, actions: PageActions) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    NessiePageHeader(number.text("address"))
    PageNote(label("smsChannel.privateHistory"))
    ClientsAccountSharePhone(session, number, "sms", actions)
    var previous by remember(id, actions.version) { mutableStateOf(emptyList<JSONObject>()) }
    var cursor by remember(id, actions.version) { mutableStateOf(JSONObject()) }
    val read = readPage(id to cursor, actions.version) {
        session.get(clientMarketingQuery("$clientMarketingApi/sms/numbers/$id/messages",
            "id" to cursor.text("id"), "at" to cursor.text("at")))
    }
    if (read.failed) NessieErrorState(label("accounts.error"), onRetry = actions::refresh)
    val page = read.value ?: return
    val rows = (previous + page.rows("items")).distinctBy { it.id }
    if (rows.isEmpty()) NessieEmptyState(label("smsChannel.empty"))
    for (row in rows) ClientMarketingLink(row.clientMarketingLabel().ifEmpty { page.text("address") }) {
        session.open("/channels/${segment(row.text("channelId"))}/threads/${segment(row.id)}")
    }
    if (!page.isNull("next")) PageButton(label("smsChannel.more")) {
        previous = rows
        cursor = page.obj("next")
    }
}
