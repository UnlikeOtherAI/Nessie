package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun DebtProposals(read: IssuedRead, value: JSONObject, current: () -> Boolean, refresh: () -> Unit) {
    val session = read.session
    val kind = read.route.kind
    val target = session.uri.getQueryParameter("debtProposal")?.lowercase()
    val path = clientsQuery("native/debt-adjustments/proposals", mapOf(
        "ledgerId" to read.books.ledger, "documentKind" to kind, "documentId" to value.id))
    val owner = InvoiceDisputes(read, value, value.text("issueDate"))
    fun allowed(row: JSONObject) = read.books.allows("invoice",
        if (row.obj("review").text("action") == "association.remap") "assign" else "edit")
    fun label(row: JSONObject) = when (row.obj("review").text("action")) {
        "dispute.record" -> session.dispute("record")
        "dispute.resolve" -> session.dispute("resolve")
        else -> session.docText("filters.reviewed_association")
    }
    FinanceProposalFeed(session, path, session.finance("channels.child.approvalGate.needsApproval"),
        target, current, refresh, { acceptsDebt(owner, it) }, ::allowed, ::label, { id ->
            val address = clientsQuery(read.route.root + "/" + value.id, mapOf("debtProposal" to id))
            if (current()) session.open(read.books.entities.path(address))
        }, refusal = { status ->
            if (status == 409) session.dispute("changed") else session.docText("states.unavailable")
        }) { row, _ ->
        val review = row.obj("review")
        NessieSection(title = value.text("number")) {
            NessieValueRow(session.docText("documentDate"), financeDay(value.text("issueDate"), session.copy.locale))
            val name = value.draftAt("content.billTo.commercial.legalName").text("value")
            NessieValueRow(session.docText("customer"), name.ifEmpty { session.docText("missingName") })
            NessieValueRow(session.dispute("reason"), review.text("reason"))
            if (review.text("action") == "association.remap") {
                val previous = review.obj("previous")
                val revision = previous.getLong("revision")
                NessieNotice(session.commercial("immutableCommercial"))
                ProposedCustomer(session, previous.obj("client"), revision)
                ProposedCustomer(session, review.obj("target"), revision + 1)
            } else ProposedDispute(owner, review)
        }
    }
}

private fun acceptsDebt(owner: InvoiceDisputes, row: JSONObject): Boolean {
    val review = row.obj("review")
    val value = owner.invoice
    val action = review.text("action")
    val kind = value.text("kind")
    val document = review.obj("document")
    val receipt = row.optJSONObject("receipt")
    val operation = "finance.native.$action" + if (action == "association.remap" && kind == "credit") "_credit" else ""
    if (row.text("operation") != operation || review.text("ledgerId") != owner.read.books.ledger ||
        document.id != value.id || document.text("kind") != kind || document.text("evidenceHash") != value.text("evidenceHash") ||
        !document.obj("debtor").financeSame(value.obj("economicDebtor")) || document.text("number") != value.text("number") ||
        document.text("issueDate") != value.text("issueDate") || review.text("reason").isBlank() ||
        !financeId(row.text("key")) || (row.text("status") == "completed") != (receipt != null) ||
        (receipt != null && (receipt.text("action") != action || receipt.text("key") != row.text("key") ||
            receipt.text("ledgerId") != review.text("ledgerId")))) return false
    if (action == "association.remap") {
        val previous = review.obj("previous")
        return review.text("meaning") == "reviewed_linkage_only" && previous.text("documentId") == value.id &&
            previous.optLong("revision") in 1L..2147483647L && runCatching {
                owner.read.session.clientFilter(previous.obj("client").toString())
                owner.read.session.clientFilter(review.obj("target").toString())
            }.isSuccess
    }
    return validDispute(owner, review, receipt)
}

private fun validDispute(owner: InvoiceDisputes, review: JSONObject, receipt: JSONObject?): Boolean {
    val value = owner.invoice
    val resolve = review.text("action") == "dispute.resolve"
    val original = review.obj("original")
    val result = review.text(if (resolve) "resolutionId" else "disputeId")
    if (value.text("kind") != "invoice" || (!resolve && review.text("action") != "dispute.record") ||
        !financeId(result) || (receipt != null && receipt.text("resultId") != result) ||
        runCatching { java.time.LocalDate.parse(review.text("effectiveDate")) }.isFailure ||
        review.obj("evidence").text("reference").isBlank() || review.text("throughSequence") == "0" ||
        !validDocumentBound("throughSequence", review.text("throughSequence")) ||
        (resolve && (original.id != review.text("disputeId") || original.text("invoiceId") != value.id ||
            original.text("ledgerId") != review.text("ledgerId") || original.text("invoiceEvidenceHash") != value.text("evidenceHash")))) {
        return false
    }
    val source = if (resolve) original else review
    val parts = source.rows("components")
    val originals = owner.parts()
    return parts.size in 1..1000 && parts.size == source.getJSONArray("components").length() && parts.all { part ->
        val match = originals.firstOrNull { it.matches(part) } ?: return@all false
        val amount = financeAmount(part.obj("money"), owner.currency)
        amount.signum() > 0 && amount <= match.maximum
    }
}

private fun DisputePart.matches(part: JSONObject) =
    listOf("lineId", "kind", "componentId").all { spec.text(it) == part.text(it) }

@Composable
private fun ProposedCustomer(session: PageSession, row: JSONObject, version: Long) {
    val title = session.finance("commsOutbox.history.version", "version" to version.toString())
    DraftCustomer(session, session.clientFilter(row.toString())) { client, _ ->
        NessieValueRow(title, client.name.ifEmpty { session.finance("live.unnamedClient") })
    }
}

@Composable
private fun ProposedDispute(owner: InvoiceDisputes, review: JSONObject) {
    val session = owner.read.session
    val resolve = review.text("action") == "dispute.resolve"
    val source = if (resolve) review.obj("original") else review
    if (resolve) NessieNotice(session.dispute("resolveReason", "reason" to source.text("reason")))
    NessieValueRow(session.dispute("date"), financeDay(review.text("effectiveDate"), session.copy.locale))
    NessieValueRow(session.dispute("reference"), review.obj("evidence").text("reference"))
    val originals = owner.parts()
    for (part in source.rows("components")) {
        val match = originals.firstOrNull { it.matches(part) } ?: continue
        NessieValueRow(match.label, financeAmount(part.obj("money"), session.copy.locale))
    }
}
