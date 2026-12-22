package works.nessie.chat

import android.content.Context
import org.json.JSONObject

internal class CommercialSource(
    val session: PageSession, val sessionId: String, val books: FinanceBooks, val record: JSONObject, val credit: Boolean,
) {
    val kind = if (credit) "credit" else "invoice"
    val action = "$kind.prepare"
    val endpoint = "${kind}s/prepare"
    val inventory = "/finance/live/${kind}s/preparations"
    val origin = inventory + (if (credit) "?originalInvoiceId=" else "?draftId=") + record.id
    val ledger = requireNotNull(books.ledger)
    fun journal(context: Context) = FinanceJournal(context, session, sessionId, ledger, record.id, action)

    suspend fun load(): CommercialFacts {
        val setup = session.invoiceSetup(books)
        val issuer = setup.issuer ?: throw DraftStateError("issuerRemedy")
        val reference = issuer.draftAt("configuration.reference")
        val series = setup.series.filter { it.text("kind") == kind && it.text("issuerId") == reference.text("issuerId") }
        if (series.isEmpty()) throw DraftStateError("issuerRemedy")
        val facts = CommercialFacts(credit, issuer, record, currentBasis(), series)
        if (facts.capacity() == null) throw DraftStateError("missingCapacity")
        return facts
    }

    private suspend fun currentBasis(): JSONObject {
        val base = "$FINANCE_API/native"
        if (credit) {
            val response = session.post("$base/credits/review", JSONObject().put("ledgerId", ledger).put("originalInvoiceId", record.id))
            val original = response.obj("originalInvoice")
            if (!session.active() || response.text("ledgerId") != ledger ||
                !response.text("expectedCorrectionSequence").matches(Regex("0|[1-9][0-9]{0,17}")) ||
                response.text("capacityBasis") != "cumulative_issued_components" ||
                response.text("customerAvailability") != "not_asserted" || response.text("issueReadiness") != "unavailable" ||
                record.text("kind") != "invoice" || original.id != record.id || original.text("number") != record.text("number") ||
                !original.obj("content").financeSame(record.obj("content")) ||
                !original.obj("calculation").financeSame(record.obj("calculation")) ||
                !original.obj("economicDebtor").financeSame(record.obj("economicDebtor")) ||
                !original.obj("issuer").financeSame(record.draftAt("authority.issuer"))) throw DraftStateError("sourceRemedy")
            return response
        }
        val revision = session.get("$base/drafts/${record.id}/revision?ledgerId=$ledger")
        if (!session.active() || revision.text("ledgerId") != ledger || revision.text("draftId") != record.id ||
            revision.getLong("revision") != record.getLong("revision") || !record.isNull("deletedAt") ||
            !revision.text("draftHash").matches(Regex("[a-f0-9]{64}"))) throw DraftStateError("sourceRemedy")
        return revision
    }

    suspend fun review(command: JSONObject, facts: CommercialFacts): JSONObject {
        if (credit) {
            val response = currentBasis()
            if (!facts.basis.financeSame(response)) throw DraftStateError("capacityRemedy")
            return response
        }
        val response = session.post("$FINANCE_API/native/invoices/review", command)
        val series = response.obj("series")
        if (!session.active() || response.text("kind") != "reviewed_saved_intent" ||
            FinanceCommitment.canonical(response.getJSONObject("command")) != FinanceCommitment.canonical(command) ||
            response.text("inputHash") != FinanceCommitment.hash(action, command) ||
            !response.obj("draft").financeSame(record.obj("content")) || !response.obj("issuer").financeSame(facts.issuer) ||
            series.id != command.text("seriesId") || series.text("ledgerId") != ledger || series.text("kind") != kind ||
            !response.getJSONObject("calculation").financeSame(record.optJSONObject("preview")) ||
            response.text("countryEvaluation") != "requires_native_operation" || response.text("issueReadiness") != "unavailable" ||
            response.text("customerAvailability") != "not_evidenced") throw DraftStateError("sourceRemedy")
        return response
    }
}

internal class InvoiceSetup(val issuer: JSONObject?, val series: List<JSONObject>)

internal suspend fun PageSession.invoiceSetup(books: FinanceBooks): InvoiceSetup {
    val ledger = requireNotNull(books.ledger)
    val base = "$FINANCE_API/native"
    val reply = page(books.entities.path("$base/issuer?ledgerId=$ledger"))
    require(reply.has("data"))
    val issuer = reply.optJSONObject("data")
    val ref = issuer?.draftAt("configuration.reference")
    val rows = page(books.entities.path("$base/series?ledgerId=$ledger")).getJSONArray("data")
    val series = rows.rows()
    require(active() && series.size == rows.length() && series.size <= 100 &&
        (ref == null || (ref.text("teamId") == route.team && ref.text("organizationId") == route.organization &&
            financeId(ref.text("issuerId")))) && series.map { it.id }.distinct().size == series.size &&
        series.all { it.text("ledgerId") == ledger && financeId(it.id) && financeId(it.text("issuerId")) &&
            it.text("kind") in setOf("invoice", "credit") })
    return InvoiceSetup(issuer, series)
}
