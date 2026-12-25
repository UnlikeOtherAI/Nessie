package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

private fun appBooksDeclares(row: JSONObject) = row.text("operation") == "finance.books.declare"

/** Whether what was asked about is still what stands. */
private fun appBooksStands(row: JSONObject, current: JSONObject): Boolean {
    val review = row.obj("review")
    val connection = current.obj("connection")
    return review.text("connectionId") == connection.id &&
        review.opt("connectionVersion")?.toString() == connection.opt("version")?.toString() &&
        review.text("generationId") == current.obj("binding").text("generationId") &&
        (review.text("state") == "active") == AppBooksCopy.active(current)
}

/** Books changes somebody asked for that an administrator has still to approve or decline. */
@Composable
internal fun AppBooksRequests(
    session: AdminSession, connectionId: String, connectionLabel: String, disambiguate: Boolean,
    setup: JSONObject, proposalId: String?, onChanged: () -> Unit,
) {
    var rows by remember { mutableStateOf(emptyList<JSONObject>()) }
    var failure by remember { mutableStateOf<String?>(null) }
    var changed by remember { mutableStateOf(false) }
    var checkedId by remember { mutableStateOf("") }
    var source by remember { mutableStateOf(JSONObject()) }
    var declaring by remember { mutableStateOf(false) }
    var retiring by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var turn by remember { mutableIntStateOf(0) }
    val scope = rememberCoroutineScope()
    val listPath = AppBooksCopy.path(connectionId) + "/proposals"
    fun message(error: Throwable) = AppBooksCopy.message(session, AppBooksCopy.reason(error.appsCode))
    LaunchedEffect(turn) {
        failure = null
        try {
            val answer = if (!proposalId.isNullOrEmpty()) {
                listOf(session.get("/api/v1/finance/proposals/${segment(proposalId)}"))
            } else {
                session.envelope(listPath).rows("data")
            }
            rows = answer.filter {
                it.text("organizationId") == session.viewer.organizationId &&
                    it.text("teamId") == session.viewer.teamId &&
                    it.obj("review").text("connectionId") == connectionId
            }
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            failure = message(error)
        }
    }
    /** Reads the books afresh so that what is approved is what stands now. */
    fun check(row: JSONObject) {
        if (busy) return
        busy = true
        changed = false
        scope.launch {
            try {
                val next = session.post(AppBooksCopy.path(connectionId) + "/prepare")
                if (appBooksStands(row, next.obj("setup"))) {
                    checkedId = row.id
                    source = next
                    if (appBooksDeclares(row)) declaring = true else retiring = true
                } else {
                    changed = true
                }
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                changed = true
            } finally {
                busy = false
            }
        }
    }
    fun decide(row: JSONObject, body: JSONObject) {
        if (busy) return
        busy = true
        scope.launch {
            try {
                session.post("$listPath/${segment(row.id)}/decision", body)
                declaring = false
                retiring = false
                onChanged()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                declaring = false
                retiring = false
                failure = message(error)
            }
            busy = false
            turn++
        }
    }
    fun approve() {
        val row = rows.firstOrNull { it.id == checkedId } ?: return
        val body = appsBody(
            "decision" to "approved", "intentHash" to row.text("intentHash"),
            "preparationId" to source.text("preparationId"),
        )
        if (appBooksDeclares(row)) body.put("exclusiveSalesOwnership", true)
        decide(row, body)
    }
    AppsStack {
        failure?.let { NessieErrorState(it, layout = NessieStateLayout.Inline, onRetry = { turn++ }) }
        if (changed) {
            NessiePageMargin {
                NessieNotice(session.adminText("apps.books.errors.bindingChanged"), tone = NessieTone.Danger)
            }
        }
        if (rows.isNotEmpty()) {
            NessieSectionHeader(session.adminText("apps.books.requests"))
            rows.forEach { row ->
                key(row.id) {
                    val status = row.text("status")
                    NessieSection {
                        NessieListRow(
                            if (appBooksDeclares(row)) session.adminText("apps.books.requestDeclare")
                            else session.adminText("apps.books.requestRetire"),
                            subtitle = if (status == "pending") null
                            else session.adminText("apps.books.requestStatus.${status}"),
                        )
                    }
                    if (status == "pending") {
                        val stands = appBooksStands(row, setup)
                        if (!stands) {
                            NessiePageMargin {
                                NessieNotice(
                                    session.adminText("apps.books.errors.bindingChanged"), tone = NessieTone.Danger,
                                )
                            }
                        }
                        AppsAction(session.adminText("apps.books.reviewRequest"), disabled = busy || !stands) {
                            check(row)
                        }
                        AppsAction(session.adminText("emailTriggerReplies.decline"), disabled = busy) {
                            decide(
                                row,
                                appsBody("decision" to "declined", "intentHash" to row.text("intentHash")),
                            )
                        }
                    }
                }
            }
        }
    }
    NessieSheet(
        session.adminText("apps.books.review"), declaring, { declaring = false }, size = NessieSheetSize.Large,
    ) {
        AppBooksDeclaration(
            session, session.viewer.teamName, source, connectionLabel, disambiguate, busy,
            onCancel = { declaring = false }, onSave = ::approve,
        )
    }
    NessieSheet(
        session.adminText("apps.books.retireTitle"), retiring, { retiring = false }, size = NessieSheetSize.Large,
    ) {
        AppBooksRetire(
            session, session.viewer.teamName, source.obj("setup"), connectionLabel, disambiguate, busy,
            onCancel = { retiring = false }, onRetire = ::approve,
        )
    }
}
