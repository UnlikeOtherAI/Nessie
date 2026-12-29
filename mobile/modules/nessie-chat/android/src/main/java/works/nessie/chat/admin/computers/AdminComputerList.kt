package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlin.math.ceil
import org.json.JSONObject
import works.nessie.ui.*

/** Where a list the server pages by cursor stands. */
internal data class AdminComputerPaging(
    val page: Int = 1,
    val limit: Int = 25,
    val cursor: String = "",
    val backward: Boolean = false,
) {
    /** `base` already carries a query. */
    fun path(base: String): String {
        val direction = if (backward) "backward" else "forward"
        val after = if (cursor.isEmpty()) "" else "&cursor=${adminQuery(cursor)}"
        return "$base&limit=$limit&direction=$direction$after"
    }

    fun turn(next: Int, meta: JSONObject): AdminComputerPaging {
        if (next <= 1) return AdminComputerPaging(limit = limit)
        val back = next < page
        return copy(page = next, cursor = meta.text(if (back) "prevCursor" else "nextCursor"), backward = back)
    }

    fun pageCount(meta: JSONObject): Int = if (meta.has("total")) {
        maxOf(1, ceil(meta.optInt("total").toDouble() / limit).toInt())
    } else page + if (meta.optBoolean("hasMore")) 1 else 0
}

private data class AdminComputerListData(
    val items: List<JSONObject>,
    val meta: JSONObject,
    val own: Int?,
    val running: Map<String, Int>,
    val syncing: Set<String>,
)

/** The value one `name=` in an address fragment carries. A confirmation token stays in memory only. */
internal fun adminComputerFragment(path: String, name: String): String =
    path.substringAfter('#', "").split('&').firstOrNull { it.startsWith("$name=") }
        ?.substringAfter('=')?.let(Uri::decode).orEmpty()

/** `/admin/computers` and a person's own computers: the list, adding one and the edits waiting for review. */
@Composable
internal fun AdminComputerList(session: AdminSession) {
    val actions = rememberActions()
    var paging by remember { mutableStateOf(AdminComputerPaging()) }
    var pairing by remember { mutableStateOf(session.query.containsKey("create")) }
    var drafts by remember { mutableStateOf(false) }
    var change by remember { mutableStateOf(session.query["accessChange"]) }
    var promotion by remember { mutableStateOf(session.query["promotion"]) }
    val token = adminComputerFragment(session.route.path, "confirmationToken")
    val title = if (session.route.pathname == "/admin/computers") session.adminText("computersHome.title")
    else session.adminText("computersHome.titlePersonal")
    AdminScreen(session.page, title, onRefresh = { actions.refresh() }) {
        NessiePageMargin { NessieNotice(session.adminText("computersHome.description")) }
        AdminComputerButton(session.adminText("computersHome.addComputer")) { pairing = true }
        NessieSection {
            NessieListRow(
                session.adminText("executors.sessions.list"),
                subtitle = session.adminText("executors.sessions.subtitle"),
                accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/admin/computers/sessions") },
            )
        }
        AdminComputerDraftsRow(session, actions.version) { drafts = true }
        actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
        AdminComputerLoad(
            session, key = paging to actions.version, every = 20_000, retainOnFailure = false,
            load = { session.readComputers(paging) },
        ) { data ->
            AdminComputerRows(session, data, actions)
            if (data.items.isNotEmpty()) {
                AdminPager(
                    session, page = paging.page, pageCount = paging.pageCount(data.meta),
                    total = data.meta.optInt("total"), pageSize = paging.limit,
                    onPage = { paging = paging.turn(it, data.meta) },
                    onPageSize = { paging = AdminComputerPaging(limit = it) },
                )
            }
        }
    }
    NessieSheet(
        session.adminText("computersHome.add.title"), pairing, { pairing = false }, size = NessieSheetSize.Large,
    ) {
        AdminComputerPairing(session, session.query["code"].orEmpty()) {
            pairing = false
            actions.refresh()
        }
    }
    NessieSheet(
        session.adminText("executors.drafts.title"), drafts, { drafts = false }, size = NessieSheetSize.Large,
    ) { AdminComputerDrafts(session, null) }
    NessieSheet(
        session.adminText("executors.review.promotionTitle"), promotion != null, { promotion = null },
        size = NessieSheetSize.Large,
    ) {
        AdminComputerPromotionReview(session, promotion.orEmpty(), token) {
            promotion = null
            actions.refresh()
        }
    }
    NessieSheet(
        session.adminText("executors.change.unknown.title"), change != null, { change = null },
        size = NessieSheetSize.Large,
    ) {
        AdminComputerChangeReview(session, change.orEmpty(), token) {
            change = null
            actions.refresh()
        }
    }
}

@Composable
private fun AdminComputerRows(session: AdminSession, data: AdminComputerListData, actions: PageActions) {
    if (data.items.isNotEmpty()) {
        NessieSection {
            data.items.forEach { record ->
                key(session.viewer.teamId, session.viewer.userId, record.id, record.obj("viewerAccess").text("kind"),
                    record.optInt("authorizationRevision")) {
                    AdminComputerRow(
                        session, record, data.running[record.id] ?: 0, record.id in data.syncing, actions,
                    )
                }
            }
        }
    }
    if (data.items.isEmpty() || data.own == 0) {
        if (data.items.isEmpty()) NessieEmptyState(session.adminText("computersHome.empty.body"))
        else AdminComputerNote(session.adminText("computersHome.othersSetUp"))
        AdminComputerSetup(session)
    }
}

private suspend fun AdminSession.readComputers(paging: AdminComputerPaging): AdminComputerListData {
    val envelope = envelope(paging.path("/api/v1/executors?index=1"))
    val mine = adminComputerOptional { envelope("/api/v1/executors?index=1&ownership=mine&limit=1") }
    val reported = adminComputerOptional { computerRows("/api/v1/executors/executor-sessions?limit=100") }
    val folders = adminComputerOptional { get("/api/v1/executors/folder-sync") }
    return AdminComputerListData(
        items = envelope.rows("data"),
        meta = envelope.obj("meta"),
        own = mine?.obj("meta")?.optInt("total"),
        running = reported.orEmpty().filter { it.text("status") in adminComputerOpenStatuses }
            .groupingBy { it.text("executorId") }.eachCount(),
        syncing = folders?.rows("computers").orEmpty().filter { it.text("status") == "live" }
            .map { it.text("executorId") }.toSet(),
    )
}

/** The one row that says folder edits wait for the reader. */
@Composable
private fun AdminComputerDraftsRow(session: AdminSession, version: Int, open: () -> Unit) {
    var sentence by remember { mutableStateOf("") }
    androidx.compose.runtime.LaunchedEffect(version) {
        val drafts = adminComputerOptional {
            session.computerRows("/api/v1/executors/executor-workspace-reviews/mine")
        } ?: return@LaunchedEffect
        val count = drafts.size
        if (count == 0) {
            sentence = ""
            return@LaunchedEffect
        }
        val computers = drafts.map { it.text("executorId") }.toSet()
        val name = if (computers.size != 1) "" else adminComputerOptional {
            session.computerRows("/api/v1/executors")
        }?.firstOrNull { it.id in computers }?.text("label").orEmpty()
        val form = session.computerForm(count)
        sentence = if (name.isEmpty()) {
            session.adminText("computersHome.drafts.noticeAnywhere_${form}", "count" to count, "computer" to name)
        } else session.adminText("computersHome.drafts.notice_${form}", "count" to count, "computer" to name)
    }
    if (sentence.isNotEmpty()) {
        NessieSection {
            NessieListRow(
                session.adminText("computersHome.drafts.review"), subtitle = sentence,
                leading = NessieRowLeading.Dot(NessieTone.Warning), accessory = NessieRowAccessory.Chevron,
                subtitleLines = 6, onClick = open,
            )
        }
    }
}
