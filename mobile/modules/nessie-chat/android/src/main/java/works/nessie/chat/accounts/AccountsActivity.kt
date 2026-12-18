package works.nessie.chat

import androidx.compose.runtime.*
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
        ClientMarketingScreen(session, label("agentLine.activity"), label("accounts.error"), actions, read) {
            val data = read.value ?: return@ClientMarketingScreen
            val threads = data.obj("data").rows("threads")
            if (threads.isEmpty()) NessieEmptyState(label("activityHistory.noUpdates"))
            for (row in threads) ClientMarketingLink(row.clientMarketingLabel().ifEmpty { label("agentLine.activity") },
                session.copy.date(row.text("lastUpdateAt").ifEmpty { row.text("createdAt") })) {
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
    } else {
        var before by remember(thread, root, actions.version) { mutableStateOf("") }
        var later by remember(thread, root, actions.version) { mutableStateOf(emptyList<JSONObject>()) }
        val read = readPage(session.route.address to before, actions.version) {
            val access = session.get(clientMarketingQuery(activity, "thread" to thread))
            require(segment(access.text("threadId")) == thread &&
                access.obj("channel").opt("viewerCanPost") == false)
            val path = "/api/v1/messaging/threads/$thread/messages"
            val parent = if (root.isNotEmpty()) session.get("$path/$root").obj("message") else null
            parent to session.page(clientMarketingQuery(path, "rootMessageId" to root, "before" to before))
        }
        ClientMarketingScreen(session, label("agentLine.activity"), label("accounts.error"), actions, read) {
            if (read.failed) return@ClientMarketingScreen
            val (parent, result) = read.value ?: return@ClientMarketingScreen
            val messages = (result.rows("data") + later).distinctBy { it.id }.sortedBy { it.text("createdAt") }
            val next = result.obj("meta").text("nextCursor")
            if (next.isNotEmpty() && next != before) PageButton(session.copy("Earlier messages")) {
                later = messages
                before = next
            }
            if (parent != null) ActivityMessage(session, parent)
            for (message in messages) {
                ActivityMessage(session, message)
                if (root.isEmpty() && message.optInt("replyCount") > 0) {
                    PageButton(session.copy("Reply in thread")) {
                        session.open(clientMarketingQuery("$entry/threads/$thread/replies/${segment(message.id)}",
                            *filters.toTypedArray()))
                    }
                }
            }
        }
    }
}

@Composable
private fun ActivityMessage(session: PageSession, message: JSONObject) {
    val author = message.obj("author").clientMarketingLabel()
    NessieSection(title = author.ifEmpty { null }) {
        PageNote(message.text("body").ifEmpty { message.text("text").ifEmpty { message.text("content") } })
        val date = session.copy.date(message.text("createdAt"))
        if (date.isNotEmpty()) PageNote(date)
    }
}

@Composable
internal fun ClientsAccountSharePhone(session: PageSession, source: JSONObject, provider: String, actions: PageActions) {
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
            actions.submit("share", label("accounts.error")) {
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
