package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*
import java.text.DateFormat

@Composable
internal fun CommercialDoorway(source: CommercialSource, current: () -> Boolean, refresh: () -> Unit) {
    val session = source.session
    if (source.books.allows(source.kind)) {
        DocumentProposals(session, source.books, source.kind, source.record.id, current, refresh)
        NessiePageMargin {
            NessieButton(session.commercial("preparation.inventory"), {
                if (current()) session.open(source.books.entities.path(source.origin))
            })
        }
    }
    if (source.books.allows(source.kind, "create") && session.uri.getQueryParameter("proposal") == null) {
        CommercialReview(source, current)
    }
}

@Composable
internal fun DocumentProposals(
    session: PageSession, books: FinanceBooks, kind: String, subject: String,
    current: () -> Boolean, refresh: () -> Unit, eligible: List<JSONObject>? = null,
) {
    val issuing = eligible != null
    val title = session.commercial(if (issuing) "preparation.finalize" else "preparation.prepare")
    val operation = "finance.native.$kind" + if (issuing) ".issue" else ".prepare"
    val stage = kind + if (issuing) "Issue" else "Prepare"
    val path = clientsQuery("native/document-proposals", mapOf("stage" to stage, "subjectId" to subject))
    val target = session.uri.getQueryParameter("proposal")?.lowercase()
    fun accepts(row: JSONObject): Boolean {
        val review = row.obj("review")
        return row.text("operation") == operation && review.text("ledgerId") == books.ledger &&
            review.text("subjectId") == subject && review.text("kind") == kind &&
            runCatching { java.time.LocalDate.parse(review.text("issueDate")) }.isSuccess && !review.isNull("calculation")
    }
    fun allowed(row: JSONObject): Boolean {
        if (!books.allows(kind, "create")) return false
        val artifact = row.draftAt("review.artifact")
        return eligible == null || eligible.any {
            financeId(artifact.id) && it.text("artifactId") == artifact.id && it.optInt("documentVersion") == artifact.optInt("version") &&
                it.text("sha256") == artifact.text("sha256")
        }
    }
    FinanceProposalFeed(session, path, title, target, current, refresh, ::accepts, ::allowed, { row ->
        val totals = row.draftAt("review.calculation")
        title + " · " + financeAmount(totals, session.copy.locale, totals.text("grossAmount"))
    }, { id ->
        val address = clientsQuery(requireNotNull(session.uri.encodedPath), mapOf("proposal" to id))
        session.open(books.entities.path(address))
    }) { row, valid ->
        val review = row.obj("review")
        val result = row.obj("receipt").text("resultId")
        NessieSection(title = title) {
            if (review.text("documentNumber").isNotEmpty()) {
                NessieValueRow(session.commercial("preparation.number"), review.text("documentNumber"))
            }
            NessieValueRow(session.commercial("fields.issueDate"), financeDay(review.text("issueDate"), session.copy.locale))
            DocumentAmounts(session, review.obj("calculation"))
            if (review.text("reason").isNotEmpty()) NessieValueRow(session.commercial("fields.reason"), review.text("reason"))
            if (row.text("status") == "pending") {
                parseTime(row.text("expiresAt"))?.let { end ->
                    val format = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, session.copy.locale)
                    NessieValueRow(session.finance("emailTriggerReplies.expires"), format.format(end))
                }
            } else if (row.text("status") == "completed" && financeId(result)) {
                NessieButton(session.commercial(if (issuing) "preparation.openIssued" else "preparation.resume"), {
                    val address = "/finance/live/${kind}s/" + (if (issuing) "" else "preparations/") + result
                    if (valid()) session.open(books.entities.path(address))
                })
            }
        }
    }
}
