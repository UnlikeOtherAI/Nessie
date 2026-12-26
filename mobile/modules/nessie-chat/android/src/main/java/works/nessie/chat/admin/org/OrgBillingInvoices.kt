package works.nessie.chat

import androidx.compose.runtime.*
import java.text.DateFormatSymbols
import java.util.Date
import java.util.Locale
import org.json.JSONObject
import works.nessie.ui.*

/** Charges and legal invoices of one month. */
@Composable
internal fun OrgBillingInvoices(session: AdminSession) {
    val mode = orgHistoryMode(session)
    // `YYYY-MM` of the billing calendar, which is kept in UTC.
    var month by remember { mutableStateOf(wireTime(Date()).take(7)) }
    var selected by remember { mutableStateOf<JSONObject?>(null) }
    val failure = session.adminText("billing.invoices.unavailable")
    OrgScreen(session, session.adminText("billing.invoices.title")) {
        OrgBillings.historyMode(session, mode)?.let { OrgNote(it) }
        OrgBillingGate(session, failure, session.adminText("billing.invoices.managerOnly")) {
            Months(session, month) { month = it }
            OrgFeed(session, OrgBillings.path(session, "/invoices?charge_month=$month") + orgHistoryQuery(mode),
                failure, id = "invoice_id", more = session.adminText("billing.invoices.loadOlder"), page = {
                    OrgFeedPage(it.obj("data").rows("invoices"), it.obj("data").text("next_cursor"))
                }, refusal = {
                    if (it.orgCode == "BILLING_ADDON_HISTORY_RECONCILIATION_REQUIRED")
                        session.adminText("billing.invoices.pendingReconciliation") else null
                }) { invoices -> InvoiceList(session, invoices) { selected = it } }
        }
    }
    selected?.let { invoice ->
        NessieSheet(invoiceTitle(session, invoice), isPresented = true, onClose = { selected = null },
            size = NessieSheetSize.Large) { Invoice(session, invoice.text("invoice_id"), month, mode) }
    }
}

@Composable
private fun Months(session: AdminSession, month: String, choose: (String) -> Unit) {
    val label = session.adminText("billing.invoices.month")
    val year = month.take(4).toIntOrNull() ?: return
    val names = DateFormatSymbols.getInstance(session.page.copy.locale).months
    NessiePageMargin {
        NessieSegmentedControl(label, year.toString(), { choose(it + month.drop(4)) },
            (year - 1..year + 1).map { NessieOption(it.toString(), it.toString()) })
    }
    OrgSelect(label, month, (1..12).map {
        NessieOption(month.take(5) + String.format(Locale.ROOT, "%02d", it), names[it - 1])
    }, onChange = choose)
}

@Composable
private fun InvoiceList(session: AdminSession, invoices: List<JSONObject>, open: (JSONObject) -> Unit) {
    if (invoices.isEmpty()) NessieEmptyState(session.adminText("billing.invoices.empty"), icon = NessieIconName.File)
    else NessieSection(footer = OrgBillings.historyIntro(session, session.adminText("billing.invoices.intro"))) {
        for (invoice in invoices) key(invoice.text("invoice_id")) {
            NessieListRow(invoiceTitle(session, invoice), subtitle = listOf(invoice.text("charged_at").take(10),
                invoiceStatus(session, invoice), invoiceTotal(session, invoice)).filter(String::isNotEmpty)
                .joinToString(" · "), accessory = NessieRowAccessory.Chevron, subtitleLines = 3,
                onClick = { open(invoice) })
        }
    }
}

private fun invoiceTitle(session: AdminSession, invoice: JSONObject): String {
    val kind = invoice.text("kind")
    return session.adminText("billing.invoices.kind.${kind}") + " · " +
        invoice.text("number").ifEmpty { session.adminText("billing.invoices.pendingDocument") }
}

private fun invoiceStatus(session: AdminSession, invoice: JSONObject): String {
    val status = invoice.text("status")
    return session.adminText("billing.invoices.status.${status}")
}

private fun invoiceTotal(session: AdminSession, invoice: JSONObject): String {
    if (invoice.text("kind") != "credit_note") return session.adminText("billing.invoices.paidThisMonth",
        "amount" to invoice.obj("payments_in_charge_month").text("display"))
    val owed = invoice.obj("totals").obj("customer_credit_due").text("display")
    return if (owed.isEmpty()) "" else session.adminText("billing.invoices.creditDue", "amount" to owed)
}

@Composable
private fun Invoice(session: AdminSession, id: String, month: String, mode: String) {
    val opener = rememberOrgFileOpener(session)
    OrgLoaded(session, OrgBillings.path(session, "/invoices/detail?invoice_id=" + adminQuery(id) +
        "&charge_month=" + month) + orgHistoryQuery(mode), session.adminText("billing.invoices.unavailable")) {
            answer, _ ->
        val invoice = answer.obj("data")
        NessieSection {
            NessieListRow(invoiceStatus(session, invoice), subtitle = invoice.text("charged_at").take(10),
                leading = NessieRowLeading.Icon(NessieIconName.File))
            for (amount in amounts(session, invoice)) key(amount) { NessieListRow(amount) }
        }
        NessieSection(title = session.adminText("billing.invoices.charges")) {
            for (charge in invoice.rows("charges")) key(charge.text("line_id")) {
                val bought = charge.text("credits_purchased")
                NessieListRow(charge.text("label"), subtitle = if (bought.isEmpty()) null
                    else session.adminText("billing.invoices.creditsPurchased",
                        "amount" to OrgFormat.decimal(session, bought)),
                    accessory = NessieRowAccessory.Value(charge.obj("amount").text("display")))
            }
        }
        val document = invoice.optJSONObject("document")
        if (document != null && invoice.optBoolean("document_available")) OrgButton(when {
            opener.running != null -> session.adminText("billing.cycles.downloading")
            invoice.text("kind") == "credit_note" -> session.adminText("billing.invoices.downloadCreditNote")
            else -> session.adminText("billing.invoices.download")
        }, primary = true, loading = opener.running != null) {
            opener.open(id, "invoice-" + id.replace(Regex("[^A-Za-z0-9_-]"), "_") + ".pdf", "application/pdf",
                OrgBillings.BASE + "/invoices/download",
                orgBody("invoice_id" to id, "document_id" to document.text("document_id")))
        } else OrgNote(session.adminText("billing.invoices.pendingDocument"))
        if (opener.failed != null) OrgNote(session.adminText("billing.cycles.downloadError"), NessieTone.Danger)
    }
}

private fun amounts(session: AdminSession, invoice: JSONObject): List<String> {
    val totals = invoice.obj("totals")
    fun shown(amount: JSONObject) = "amount" to amount.text("display")
    val gross = totals.obj("gross_total")
    val tax = session.adminText("billing.invoices.tax", "amount" to totals.obj("tax").text("display")
        .ifEmpty { session.adminText("billing.invoices.unconfirmed") })
    val owed = totals.optJSONObject("customer_credit_due")
    val refunded = totals.obj("refunded_amount")
    if (invoice.text("kind") == "credit_note") return listOfNotNull(
        session.adminText("billing.invoices.creditNoteAmount", shown(gross)),
        owed?.let { session.adminText("billing.invoices.creditDue", shown(it)) }, tax)
    return listOfNotNull(
        session.adminText("billing.invoices.paidThisMonth", shown(invoice.obj("payments_in_charge_month"))),
        session.adminText("billing.invoices.gross", shown(gross)), tax,
        session.adminText("billing.invoices.totalPaid", shown(totals.obj("total_paid"))),
        if (refunded.text("amount_minor") in listOf("", "0")) null
        else session.adminText("billing.invoices.refunded", shown(refunded)),
        session.adminText("billing.invoices.outstanding", shown(totals.obj("outstanding"))))
}
