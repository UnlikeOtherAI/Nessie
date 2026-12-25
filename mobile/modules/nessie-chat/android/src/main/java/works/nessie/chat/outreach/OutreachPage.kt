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
    val canWrite get() = admin || endpoints.any { it.optBoolean("canManage") }
}

internal suspend fun PageSession.outreachRights(): OutreachRights = coroutineScope {
    val endpointsJob = async { get("$clientMarketingApi/endpoints").rows("endpoints") }
    val meJob = async { get("/api/auth/me") }
    val me = meJob.await()
    val roles = me.obj("user").optJSONArray("roleIds")
    OutreachRights(endpointsJob.await(), me.obj("context").text("teamId") == route.team &&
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
    var cursor by remember(actions.version) { mutableStateOf("") }
    var earlier by remember(actions.version) { mutableStateOf(emptyList<JSONObject>()) }
    val read = readPage(session.route.address to cursor, actions.version) {
        coroutineScope {
            val url = if (type == "batches" && id.isEmpty()) clientMarketingQuery(path,
                "cursor" to cursor, "recordId" to session.uri.getQueryParameter("recordId").orEmpty(),
                "conversationId" to session.uri.getQueryParameter("conversationId").orEmpty()) else path
            val dataJob = async { session.get(url) }
            val rightsJob = async { session.outreachRights() }
            dataJob.await() to rightsJob.await()
        }
    }
    ClientMarketingScreen(session, title, outreachCopy(session, "r.batch.notFound"), actions, read) {
        val (data, rights) = read.value ?: return@ClientMarketingScreen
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
            val canCreate = if (type == "templates") rights.canWrite else rights.writers.isNotEmpty()
            if (canCreate) PageButton(outreachCopy(session, if (type == "templates") "t.list.new" else "r.home.newBatch")) {
                create = !create
            }
            if (create && canCreate) {
                if (type == "templates") OutreachTemplateCreate(session, root, actions)
                else OutreachBatchEditor(session, root, JSONObject(), rights, actions) { next ->
                    session.open("$outreachHome/batches/${segment(next.id)}")
                }
            }
            val rows = (earlier + data.rows(if (type == "templates") "templates" else "rows")).distinctBy { it.id }
            if (rows.isEmpty()) NessieEmptyState(outreachCopy(session, if (type == "templates") "t.list.firstTime.body"
                else "r.home.firstTime.body"))
            for (row in rows) ClientMarketingLink(row.clientMarketingLabel(),
                row.text("status").ifEmpty { null }?.let { outreachCopy(session, "r.status.$it") }) {
                session.open("$outreachHome/$type/${segment(row.id)}")
            }
            val next = data.obj("meta").text("nextCursor")
            if (next.isNotEmpty() && next != cursor) PageButton(outreachCopy(session, "r.home.more")) {
                earlier = rows
                cursor = next
            }
        }
    }
}
