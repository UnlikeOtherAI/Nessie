package works.nessie.chat

import org.json.JSONObject

internal fun financeRecorded(event: JSONObject, point: JSONObject): Boolean {
    val sequence = event.text("sequence").toULongOrNull() ?: return false
    val cutoff = point.text("throughSequence").toULongOrNull() ?: return false
    return event.text("ledgerId") == point.text("ledgerId") && sequence > 0uL && sequence <= cutoff &&
        parseTime(event.text("knownAt")) != null && parseTime(event.text("effectiveAt")) != null &&
        event.text("knownAt") <= point.text("knownThrough") && event.text("effectiveAt") <= point.text("effectiveThrough")
}

internal class IssuedRead(val session: PageSession, val books: FinanceBooks, val route: IssuedAddress) {
    private val ledger = requireNotNull(books.ledger)
    private val root = "$FINANCE_API/native/" + route.kind + "s/"
    private val requested = route.bounds + ("ledgerId" to ledger)

    private fun selected(value: JSONObject) =
        value.text("organizationId") == session.route.organization && value.text("teamId") == session.route.team

    private fun inScope(point: JSONObject) = selected(point) && requested.all { (key, value) -> point.text(key) == value } &&
        boundaryKeys.all { validDocumentBound(it, point.text(it)) }

    private fun valid(value: JSONObject): Boolean {
        val authority = value.obj("authority")
        val debtor = value.obj("economicDebtor")
        val client = value.draftAt("association.client")
        return value.text("kind") == route.kind && financeId(value.id) &&
            financeLedgerMatches(session, authority.obj("ledger"), ledger) && selected(authority.obj("issuer")) &&
            authority.obj("issuer").financeSame(value.draftAt("issuerConfiguration.reference")) && selected(debtor) &&
            value.draftAt("content.billTo.reference").financeSame(debtor) && selected(client) &&
            value.obj("association").text("documentId") == value.id && value.text("number").isNotEmpty() &&
            runCatching { java.time.LocalDate.parse(value.text("issueDate")) }.isSuccess &&
            value.draftAt("content.issueDate").text("value") == value.text("issueDate") &&
            value.draftAt("content.currency").text("value") == value.obj("calculation").text("currency") &&
            value.obj("calculation").text("currency") in recordFinanceScales && financeId(value.text("operationId")) &&
            value.text("evidenceHash").length == 64 && (route.kind == "invoice" || financeId(value.text("originalInvoiceId")))
    }

    suspend fun inventory(size: Int, economicDebtor: Boolean = false): JSONObject {
        val basis = if (economicDebtor) "economic_debtor" else "reviewed_association"
        val filter = route.client?.let { JSONObject().put("basis", basis).put("client", JSONObject(it.reference)) }
        val query = JSONObject().put("snapshot", JSONObject(requested)).put("filter", filter ?: JSONObject.NULL)
            .put("limit", size).put("cursor", route.paging.cursor)
        val data = session.post(root + "query", query)
        val point = data.obj("snapshot")
        val page = data.obj("page")
        val next = data.text("nextCursor")
        val rows = page.rows("documents")
        val matches = if (filter != null) filter.financeSame(data.optJSONObject("filter")) else data.has("filter") && data.isNull("filter")
        require(session.active() && inScope(point) && completeFinanceCoverage(data.obj("coverage"), point) &&
            data.text("labels") == "historical_document_evidence" && matches && data.text("sourceIdentity").length == 64 &&
            page.text("throughSequence") == point.text("throughSequence") && rows.size == page.getJSONArray("documents").length() &&
            rows.size <= size && rows.map { it.id }.distinct().size == rows.size && rows.all {
                val debtor = if (economicDebtor) it.obj("economicDebtor") else it.draftAt("association.client")
                valid(it) && (filter == null || debtor.financeSame(filter.obj("client")))
            } && if (data.isNull("nextCursor")) page.text("coverage") == "exhausted" && page.isNull("nextAfterId")
            else page.text("coverage") == "page" && financeId(page.text("nextAfterId")) &&
                DocumentCursor.valid(next) && next !in route.paging.stack)
        return data
    }

    suspend fun detail(id: String): JSONObject {
        val data = session.get(clientsQuery(root + id, requested))
        val point = data.draftAt("coverage.point")
        val record = data.obj("document")
        val value = record.obj("value")
        val event = record.obj("event")
        require(session.active() && inScope(point) && completeFinanceCoverage(data.obj("coverage"), point) &&
            data.text("labels") == "historical_document_evidence" && value.id == id && valid(value) &&
            event.text("entityId") == id && event.text("operationId") == value.text("operationId") &&
            event.text("kind") == route.kind + ".issue" && financeRecorded(event, point) &&
            financeRecorded(record.obj("associationEvent"), point) && record.text("dueDate") == value.draftAt("content.dueDate").text("value"))
        return data
    }

    suspend fun amounts(value: JSONObject, point: JSONObject): JSONObject {
        val snapshot = financeSnapshot(point).toMap()
        val invoice = route.kind == "invoice"
        val data: JSONObject
        val keys: List<String>
        if (invoice) {
            data = session.get(clientsQuery(root + value.id + "/balance", snapshot))
            val balance = data.obj("balance")
            val invoice = data.draftAt("document.value")
            val event = data.draftAt("document.event")
            require(balance.text("invoiceId") == value.id && balance.text("basis") == "complete_native_ledger" &&
                invoice.obj("economicDebtor").financeSame(value.obj("economicDebtor")) &&
                invoice.obj("authority").financeSame(value.obj("authority")) &&
                invoice.obj("calculation").financeSame(value.obj("calculation")) &&
                event.text("operationId") == invoice.text("operationId") && financeRecorded(event, point) &&
                data.getJSONArray("allocations").length() == data.rows("allocations").size &&
                data.rows("allocations").all { it.obj("value").text("invoiceId") == value.id })
            keys = listOf("gross", "activePayments", "activeCredits", "outstanding")
        } else {
            val source = JSONObject().put("kind", "credit").put("creditId", value.id)
            data = session.post("$FINANCE_API/native/allocations/query", JSONObject().put("snapshot", JSONObject(snapshot)).put("source", source))
            require(data.draftAt("capacity.source").financeSame(source))
            keys = listOf("original", "activeAllocated", "recordedRefunds", "available")
        }
        val record = data.obj(if (invoice) "document" else "record").obj("value")
        val result = data.obj(if (invoice) "balance" else "capacity")
        val currency = value.obj("calculation").text("currency")
        val amounts = keys.map { financeAmount(result.obj(it), currency) }
        require(session.active() && completeFinanceCoverage(data.obj("coverage"), point) && record.id == value.id &&
            record.text("kind") == route.kind && record.text("evidenceHash") == value.text("evidenceHash") &&
            result.text("throughSequence") == point.text("throughSequence") &&
            amounts[0].compareTo(value.obj("calculation").text("grossAmount").toBigDecimal()) == 0 &&
            amounts[0].compareTo(amounts[1] + amounts[2] + amounts[3]) == 0)
        return result
    }

    suspend fun receipt(value: JSONObject, point: JSONObject): Boolean {
        val id = value.text("operationId")
        val path = clientsQuery("$FINANCE_API/native/operation-ids/$id", financeSnapshot(point).toMap())
        val data = session.get(path)
        require(session.active() && point.financeSame(data.obj("snapshot")))
        if (data.isNull("receipt") && data.text("absence") == "no_committed_receipt_in_snapshot") return false
        val receipt = data.obj("receipt")
        require(data.isNull("absence") && receipt.id == id && receipt.text("outcome") == "committed" &&
            receipt.text("resultId") == value.id && receipt.text("action") == route.kind + ".issue" && financeRecorded(receipt, point))
        return true
    }
}
