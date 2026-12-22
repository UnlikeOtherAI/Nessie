package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun IssuedDetail(
    read: IssuedRead, sessionId: String, data: JSONObject, current: () -> Boolean, refresh: () -> Unit,
) {
    val session = read.session
    val books = read.books
    val record = data.obj("document")
    val value = record.obj("value")
    val kind = read.route.kind
    val point = data.draftAt("coverage.point")
    val cutoff = issuedBounds(point)
    val number = value.text("number")
    NessieSection(title = session.docText("$kind.title", "number" to number)) {
        DocumentCoverage(session, point)
        NessieValueRow(session.docText("documentDate"), financeDay(value.text("issueDate"), session.copy.locale))
        if (kind == "invoice") {
            val due = record.text("dueDate")
            NessieValueRow(session.docText("dueDate"),
                if (due.isBlank()) session.docText("missingDate") else financeDay(due, session.copy.locale))
        }
    }
    if (kind == "credit") NessieSection(title = session.docText("credit.correction")) {
        NessieNotice(value.text("reason"))
        if (books.allows("invoice")) NessieButton(session.docText("credit.original"), {
            val invoice = "/finance/live/invoices/" + value.text("originalInvoiceId")
            if (current()) session.open(books.entities.path(clientsQuery(invoice, cutoff)))
        })
    }
    IssuedEvidence(session, value)
    if (kind == "credit" && read.route.live) {
        SettlementWorkspace(session, sessionId, books, current) { book, valid, journal ->
            SettlementDetail(PaymentSource(book, value.id, value), journal, valid)
        }
    } else key(cutoff) { IssuedAmounts(read, value, point) }
    if (read.route.live) DebtProposals(read, value, current, refresh)
    if (kind == "invoice") {
        val firstDay = record.obj("event").text("effectiveAt").take(10)
        DisputeSection(InvoiceDisputes(read, value, firstDay), current)
        val source = CommercialSource(session, sessionId, books, value, true)
        CommercialDoorway(source, current, refresh)
    }
    val artifact = FinanceArtifact(requireNotNull(books.ledger), kind, value.id, "pdf")
    ArtifactDownload(session, session.docText("artifacts.pdf"), "$number.pdf", artifact, current)
    NessiePageMargin { NessieNotice(session.docText("artifacts.note")) }
    var check by remember(value.text("operationId")) { mutableIntStateOf(0) }
    NessieSection(title = session.docText("recovery.title")) {
        NessieButton(session.docText("recovery.check"), { if (current()) check++ })
        if (check > 0) key(check, cutoff) {
            FinanceRead(session, rememberActions(), { read.receipt(value, point) }, failureKey = ::issuedFailure) { result, _ ->
                NessieNotice(session.docText(if (result) "recovery.committed" else "recovery.unknown"))
            }
        }
        NessieNotice(session.docText("recovery.readOnly"))
    }
}

@Composable
private fun IssuedAmounts(read: IssuedRead, value: JSONObject, point: JSONObject) {
    val session = read.session
    val kind = value.text("kind")
    NessieSection(title = session.docText("$kind.balance")) {
        FinanceRead(session, rememberActions(), { read.amounts(value, point) }, failureKey = ::issuedFailure) { result, _ ->
            val labels = if (kind == "invoice") listOf("payments" to "activePayments", "credits" to "activeCredits", "due" to "outstanding")
                else listOf("allocated" to "activeAllocated", "refunds" to "recordedRefunds", "available" to "available")
            for ((name, field) in labels) NessieValueRow(session.docText("$kind.$name"), financeAmount(result.obj(field), session.copy.locale))
        }
        NessieNotice(session.docText("$kind.balanceNote"))
    }
}

@Composable
private fun IssuedEvidence(session: PageSession, value: JSONObject) {
    val content = value.obj("content")
    val calc = value.obj("calculation")
    val payer = content.obj("payer").optJSONObject("commercial")
    val kind = value.text("kind")
    fun money(text: String) = financeAmount(calc, session.copy.locale, text)
    NessieSection(title = session.docText("commercial")) {
        NessieNotice(session.docText("historical"))
        NessieValueRow(session.docText("issuer"), session.issuerDetails(value.draftAt("issuerConfiguration.business")))
        NessieValueRow(session.docText("customer"), session.buyerDetails(content.draftAt("billTo.commercial")))
        if (payer != null) {
            NessieValueRow(session.docText("documentPayer"), payer.obj("legalName").text("value").ifEmpty { session.docText("missingName") })
            NessieNotice(session.docText("payerNote"))
        }
        if (!value.draftAt("association.client").financeSame(value.obj("economicDebtor"))) {
            NessieNotice(session.docText("associationChanged"))
        }
    }
    NessieSection(title = session.docText("lines")) {
        if (kind == "credit") NessieNotice(session.docText("credit.lineNote"))
        val inputs = content.rows("lines").associateBy { it.text("lineId") }
        for (row in calc.rows("lines")) {
            val description = inputs[row.text("lineId")]?.obj("description")?.text("value").orEmpty()
            val taxes = row.rows("taxComponents").joinToString("\n") { money(it.text("amount")) }
            NessieValueRow(session.docText("description"), description.ifEmpty { session.docText("missingDescription") })
            NessieValueRow(session.docText("net"), money(row.text("netAmount")))
            NessieValueRow(session.docText("tax"), taxes.ifEmpty { session.docText("noTax") })
            NessieValueRow(session.docText("$kind.gross"), money(row.text("grossAmount")))
        }
        for (field in listOf("netAmount", "taxAmount", "grossAmount")) {
            NessieValueRow(session.docText("totals.$field"), money(calc.text(field)))
        }
        val terms = content.obj("terms").text("value")
        if (terms.isNotEmpty()) NessieNotice(terms)
    }
}

private fun retainedAddress(value: JSONObject, wrapped: Boolean): String {
    val lines = value.optJSONArray("lines")
    val fields = listOf("locality", "region", "postalCode", "countryCode")
    val parts = (0 until (lines?.length() ?: 0)).map { lines?.opt(it) } + fields.map { value.opt(it) }
    return parts.mapNotNull { if (wrapped) (it as? JSONObject)?.text("value") else it as? String }
        .filter(String::isNotEmpty).joinToString(", ")
}

private fun PageSession.issuerDetails(row: JSONObject): String {
    val name = row.text("legalName").ifEmpty { docText("missingName") }
    val numbers = row.rows("registrations") + row.rows("taxRegistrations")
    val lines = listOf(name, retainedAddress(row.obj("postalAddress"), false)) +
        numbers.map { it.text("scheme") + " · " + it.text("value") }
    return lines.filter(String::isNotBlank).joinToString("\n")
}

private fun PageSession.buyerDetails(row: JSONObject): String {
    val name = row.obj("legalName").text("value").ifEmpty { docText("missingName") }
    val lines = mutableListOf(name, retainedAddress(row.obj("address"), true))
    for (key in listOf("registration", "taxIdentifier")) {
        val field = row.obj(key).text("value")
        if (field.isNotBlank()) lines.add(docText(key, "value" to field))
    }
    return lines.filter(String::isNotBlank).joinToString("\n")
}
