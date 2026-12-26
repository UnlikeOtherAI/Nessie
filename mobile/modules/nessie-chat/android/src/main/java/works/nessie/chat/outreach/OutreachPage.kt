package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import works.nessie.ui.*

internal const val outreachApi = "$clientMarketingApi/outreach"
internal const val outreachHome = "/comms/outreach"
internal const val outboxHome = "/comms/outbox"

internal fun outreachCopy(session: PageSession, key: String, vararg args: Pair<String, Any?>) =
    session.copy.text("ClientsOutreach", key, *args)

internal data class OutreachRights(val endpoints: List<JSONObject>, val admin: Boolean) {
    val writers get() = endpoints.filter { (admin || it.optBoolean("canManage")) &&
        it.text("status") == "active" && it.text("provider") in listOf("email", "sms", "whatsapp") }
    /** The channels a new batch can go out on. WhatsApp batches are not delivered yet. */
    val creators get() = writers.filter { it.text("provider") != "whatsapp" }
    /** The channels a WhatsApp wording can be submitted through; a number connected under Channels is not one. */
    val templateSenders get() = writers.filter { it.text("provider") == "whatsapp" &&
        (it.isNull("whatsAppTemplateSender") || it.optBoolean("whatsAppTemplateSender")) }
    val canWrite get() = admin || endpoints.any { it.optBoolean("canManage") }
}

internal suspend fun PageSession.outreachRights(): OutreachRights = coroutineScope {
    val endpointsJob = async { get("$clientMarketingApi/endpoints").rows("endpoints") }
    val meJob = async { get("/api/auth/me") }
    val endpoints = endpointsJob.await()
    val me = meJob.await()
    val roles = me.obj("user").optJSONArray("roleIds")
    OutreachRights(endpoints, me.obj("context").text("teamId") == route.team &&
        roles != null && (0 until roles.length()).any { roles.optString(it) in listOf("owner", "admin") })
}

@Composable
internal fun OutreachPage(session: PageSession) {
    if (!session.clientMarketingScope()) return
    val parts = session.uri.pathSegments
    val box = parts.getOrNull(1) == "outbox"
    val actions = rememberActions()
    if (box) {
        OutboxPage(session, segment(parts.getOrNull(2).orEmpty()), actions)
        return
    }
    val type = if (parts.getOrNull(2) == "templates" || session.uri.getQueryParameter("tab") == "templates") {
        "templates"
    } else "batches"
    val id = segment(parts.getOrNull(3).orEmpty())
    val tab = if (type == "templates") "r.home.templatesTitle" else "r.home.title"
    val title = outreachCopy(session, tab)
    val root = "$outreachApi/$type"
    val path = if (id.isEmpty()) root else "$root/$id"
    // Pages are counted, not held: the timed reload reads again everything already shown.
    var pages by remember(session.route.address) { mutableIntStateOf(1) }
    val read = readPage(session.route.address, actions.version) {
        coroutineScope {
            val rightsJob = async { session.outreachRights() }
            val listedJob = if (id.isNotEmpty()) null else async {
                outreachPages(session,
                    if (type == "templates") path else clientMarketingQuery(path,
                        "recordId" to session.uri.getQueryParameter("recordId").orEmpty(),
                        "conversationId" to session.uri.getQueryParameter("conversationId").orEmpty()),
                    if (type == "templates") "templates" else "rows", pages)
            }
            val dataJob = if (id.isEmpty()) null else async { session.get(path) }
            Triple(dataJob?.await() ?: JSONObject(), listedJob?.await(), rightsJob.await())
        }
    }
    // As on the web: every 4 seconds while a batch is going out, every 30 otherwise.
    val listed = read.value?.second
    val seconds = if (listed == null || type == "templates") 0
        else if (listed.rows.any { it.text("status") == "sending" }) 4 else 30
    LaunchedEffect(session.route.address, seconds) {
        while (seconds > 0) {
            kotlinx.coroutines.delay(seconds * 1_000L)
            if (actions.busy == null) actions.refresh()
        }
    }
    val failed = outreachCopy(session, when {
        type == "templates" -> if (id.isEmpty()) "t.list.loadFailed" else "t.page.loadFailed"
        else -> if (id.isEmpty()) "r.home.loadFailed" else "r.batch.loadFailed"
    })
    ClientMarketingScreen(session, title, failed, actions, read) {
        val (data, found, rights) = read.value ?: return@ClientMarketingScreen
        if (id.isNotEmpty()) {
            if (type == "templates") OutreachTemplate(session, path, data.obj("template"), rights, actions)
            else OutreachBatch(session, path, data, rights, actions)
        } else {
            var create by remember { mutableStateOf(session.uri.getQueryParameter("new") == "1") }
            NessieSection {
                ClientMarketingLink(outreachCopy(session, "b.title")) { session.open(outboxHome) }
                if (type == "templates") ClientMarketingLink(outreachCopy(session, "r.home.title")) {
                    session.open(outreachHome)
                } else ClientMarketingLink(outreachCopy(session, "r.home.templatesTitle")) {
                    session.open("$outreachHome?tab=templates")
                }
            }
            // As on the web, anyone may start a batch; the form says when there is no channel to send from.
            val canCreate = type != "templates" || rights.canWrite
            if (canCreate) PageButton(outreachCopy(session, if (type == "templates") "t.list.new" else "r.home.newBatch")) {
                create = !create
            }
            if (create && canCreate) {
                if (type == "templates") OutreachTemplateCreate(session, root, actions)
                else OutreachBatchEditor(session, root, JSONObject(), rights, actions) { next ->
                    session.open("$outreachHome/batches/${segment(next.id)}")
                }
            }
            val rows = found?.rows.orEmpty().filter { it.text("archivedAt").isEmpty() }
            if (rows.isEmpty()) NessieEmptyState(outreachCopy(session, if (type == "templates") "t.list.firstTime.body"
                else "r.home.firstTime.body"))
            for (row in rows) key(row.id) {
                val detail = if (type == "templates") outreachCopy(session, "r.purpose." + row.text("purpose")) +
                    "\n" + outreachWordingSummary(session, row)
                else outreachBatchDetail(session, row)
                NessieListRow(row.clientMarketingLabel(), subtitle = detail, subtitleLines = 5,
                    accessory = NessieRowAccessory.Chevron,
                    onClick = { session.open("$outreachHome/$type/${segment(row.id)}") })
            }
            if (found?.next?.isNotEmpty() == true) PageButton(outreachCopy(session, "r.home.more"), !read.loading) {
                pages++
                actions.refresh()
            }
        }
    }
}
