package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Date

private val states = mapOf("pending" to "statusPending", "completed" to "statusApproved", "declined" to "statusRejected",
    "cancelled" to "statusCancelled", "expired" to "statusExpired")

@Composable
internal fun FinanceProposalFeed(
    session: PageSession, path: String, title: String, target: String?, current: () -> Boolean,
    refresh: () -> Unit, accepts: (JSONObject) -> Boolean, canApprove: (JSONObject) -> Boolean,
    label: (JSONObject) -> String, open: (String) -> Unit,
    include: (JSONObject) -> Boolean = { true },
    declaration: (JSONObject) -> JSONObject? = { null },
    mail: Boolean = false,
    // The web's sentence for a refusal where this area has its own; without one, the cash words.
    refusal: ((Int) -> String)? = null,
    review: @Composable (JSONObject, () -> Boolean) -> Unit,
) {
    val actions = rememberActions()
    var asked by remember { mutableStateOf<Pair<String, String>?>(null) }
    fun matches(row: JSONObject) = row.text("organizationId") == session.route.organization &&
        row.text("teamId") == session.route.team && financeId(row.id) && (target == null || row.id == target) &&
        row.text("approverId") == session.route.user && row.text("intentHash").matches(Regex("[a-f0-9]{64}")) &&
        (row.text("status") in states || (mail && row.text("status") in setOf("dispatching", "delivery_unknown"))) &&
        parseTime(row.text("expiresAt")) != null && accepts(row)
    FinanceRead(session, actions, {
        val rows = if (target != null) {
            require(financeId(target))
            listOf(session.financeRead("proposals/$target"))
        } else {
            val response = try {
                session.page(session.booked("$FINANCE_API/$path")).getJSONArray("data")
            } catch (error: PageFailure) {
                if (error.code == "HTTP_403") JSONArray() else throw error
            }
            response.rows().also { require(it.size == response.length()) }
        }
        require(rows.all(::matches) && rows.map { it.id }.distinct().size == rows.size)
        if (target != null) require(rows.all(include))
        rows.filter(include)
    }) { rows, valid ->
        val allowed = { valid() && current() }
        if (target != null) {
            val row = rows.single()
            val status = row.text("status")
            NessiePageMargin {
                val message = when {
                    mail && status == "dispatching" -> session.delivery("state.sending")
                    mail && status == "delivery_unknown" -> session.delivery("state.unknown")
                    mail && status == "completed" -> session.delivery("state.accepted")
                    else -> session.finance("channels.child.approvalGate." + states.getValue(status))
                }
                NessieNotice(message, title = label(row))
                if (status == "pending") NessieNotice(
                    session.finance("emailTriggerReplies.expires") + " " + session.copy.date(row.text("expiresAt")))
            }
            if (mail && status in setOf("dispatching", "delivery_unknown")) {
                NessiePageMargin { NessieButton(session.delivery("check"), actions::refresh) }
            }
            // A decision that did take after all needs no words about why it did not.
            val failed = asked?.takeIf { it.first == row.id && it.second != status }
            actions.error?.takeIf { failed != null }?.let {
                NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) }
            }
            review(row, allowed)
            if (status == "pending") NessiePageMargin {
                fun decide(approve: Boolean) {
                    if (!allowed() || actions.busy != null || (approve && !canApprove(row))) return
                    if (parseTime(row.text("expiresAt"))?.after(Date()) != true) { actions.refresh(); return }
                    asked = row.id to if (approve) "completed" else "declined"
                    actions.submitRecovering("decision", { proposalRefusal(session, it, refusal) }) {
                        try {
                            val result = session.financeRead("proposals/$target/decision",
                                JSONObject().put("intentHash", row.text("intentHash"))
                                    .put("decision", if (approve) "approved" else "declined")
                                    .put("declaration", if (approve) declaration(row) else null))
                            require(matches(result) && result.text("intentHash") == row.text("intentHash") &&
                                result.text("status") == if (approve) "completed" else "declined")
                            refresh()
                        } catch (cancelled: CancellationException) {
                            throw cancelled
                        } catch (failure: Exception) {
                            actions.refresh()
                            throw failure
                        }
                    }
                }
                val approve = if (mail) session.delivery("send") else session.finance("channels.child.approvalGate.approve")
                NessieButton(approve, { decide(true) },
                    fullWidth = true, variant = NessieButtonVariant.Primary, enabled = actions.busy == null && canApprove(row))
                NessieButton(session.finance("emailTriggerReplies.decline"), { decide(false) },
                    fullWidth = true, enabled = actions.busy == null)
            }
        } else if (rows.isNotEmpty()) NessieSection(title = title) {
            for (row in rows) NessieListRow(label(row), accessory = NessieRowAccessory.Chevron,
                onClick = { if (allowed()) open(row.id) })
        }
    }
}

/**
 * Why a decision was refused, in the web's words. An answer that never came, or that the server could
 * not finish, leaves the outcome unknown, and only that says so.
 */
private fun proposalRefusal(session: PageSession, error: Exception, words: ((Int) -> String)?): String {
    val status = (error as? PageFailure)?.code?.removePrefix("HTTP_")?.toIntOrNull()
    if (status == null || status !in 400..499 || status == 408) return session.finance("employee.uncertain")
    if (words != null) return words(status)
    val key = cashFailure(error)
    return session.finance(if (key == "employee.uncertain") "cash.unavailable" else key)
}

private val operations = mapOf("setup" to "createBooks", "account" to "addAccount", "post" to "post",
    "reverse" to "reverseJournal", "close" to "closePeriod")

private fun LedgerScope.matchesProposal(row: JSONObject): Boolean {
    val review = row.obj("review")
    val command = review.obj("command")
    val action = command.text("action")
    if (action !in operations || row.text("operation") != "finance.general_ledger." + action ||
        (!review.isNull("book") && review.obj("book").id != book.id) ||
        review.optJSONArray("lines") == null || (action == "post" && review.rows("lines").size != command.rows("lines").size) ||
        (action == "close" && review.isNull("closeCoverage"))) return false
    if (row.text("status") != "completed") return row.isNull("receipt")
    val receipt = row.obj("receipt")
    return receipt.text("key") == row.id && financeId(receipt.id) && ledgerSequence.matches(receipt.text("sequence"))
}

@Composable
internal fun LedgerProposals(scope: LedgerScope) {
    val session = scope.session
    FinanceProposalFeed(session, "general-ledger/proposals", session.ledger("proposals"), scope.params["proposal"],
        scope.current, scope.actions::refresh, scope::matchesProposal,
        canApprove = {
            if (it.obj("review").obj("command").text("action") == "close") scope.data.getBoolean("canClose") else scope.write
        }, label = {
            val command = it.obj("review").obj("command")
            val title = session.ledger(operations.getValue(command.text("action")))
            listOf(title, command.text("memo")).filter { text -> text.isNotEmpty() }.joinToString(" · ")
        }, open = { scope.open("", mapOf("proposal" to it)) }) { row, valid ->
        val review = row.obj("review")
        val command = review.obj("command")
        val action = command.text("action")
        val source = command.optJSONObject("source")
        val references = source?.let { listOf(it.obj("primary")) + it.rows("aliases") }.orEmpty()
        NessieSection {
            when (action) {
                "setup" -> {
                    NessieValueRow(session.ledger("currency"), command.text("currency"))
                    NessieValueRow(session.ledger("opensOn"), command.text("opensOn"))
                }
                "account" -> {
                    NessieValueRow(session.ledger("account"), ledgerName(command))
                    NessieValueRow(session.ledger("accountKind"), session.ledger(command.text("kind")))
                }
                "post" -> NessieValueRow(session.ledger("journalKind"), session.ledger(command.text("kind")))
            }
            if (!command.isNull("date")) {
                NessieValueRow(session.ledger("effectiveDate"), command.text("date"))
                NessieValueRow(session.ledger("memo"), command.text("memo"))
            }
            review.optJSONObject("book")?.let { NessieValueRow(session.ledger("sequence"), it.text("throughSequence")) }
            source?.text("distinctReason")?.takeIf { it.isNotEmpty() }?.let { NessieValueRow(session.ledger("reason"), it) }
            source?.optJSONObject("priorPeriod")?.let {
                NessieValueRow(session.ledger("sourceDate"), it.text("sourceDate"))
                NessieValueRow(session.ledger("priorPeriodReason"), it.text("reason"))
            }
        }
        review.optJSONObject("closeCoverage")?.let { NessiePageMargin { NessieNotice(session.ledgerCoverage(it)) } }
        LedgerLines(session, review.rows("lines"), review.obj("book"), references)
        row.optJSONObject("receipt")?.let { receipt ->
            NessiePageMargin {
                NessieButton(session.ledger("viewPosting"), {
                    val fields = mapOf("throughSequence" to receipt.text("sequence"))
                    if (valid()) when (action) {
                        "setup" -> scope.open("")
                        "account", "close" -> scope.open("/history", fields)
                        else -> scope.journal(receipt.id, fields)
                    }
                })
            }
        }
    }
}
