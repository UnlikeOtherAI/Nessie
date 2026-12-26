package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** The mode a billing history was opened for, carried by its address; empty for the current one. */
internal fun orgHistoryMode(session: AdminSession): String =
    session.query["billing_mode"]?.takeIf { it == "live" || it == "sandbox" }.orEmpty()

internal fun orgHistoryQuery(mode: String): String = if (mode.isEmpty()) "" else "&billing_mode=$mode"

/** Monthly charges and their documents. */
@Composable
internal fun OrgBillingCycles(session: AdminSession) {
    val mode = orgHistoryMode(session)
    var selected by remember { mutableStateOf<JSONObject?>(null) }
    val failure = session.adminText("billing.cycles.unavailable")
    OrgScreen(session, session.adminText("billing.cycles.title")) {
        OrgBillings.historyMode(session, mode)?.let { OrgNote(it) }
        OrgBillingGate(session, failure, session.adminText("billing.cycles.managerOnly")) {
            NessieSection {
                NessieListRow(session.adminText("billing.invoices.view"),
                    leading = NessieRowLeading.Icon(NessieIconName.File), accessory = NessieRowAccessory.Chevron,
                    onClick = {
                        session.open("/admin/billing/invoices" + if (mode.isEmpty()) "" else "?billing_mode=$mode")
                    })
            }
            OrgFeed(session, OrgBillings.path(session, "/cycles") + orgHistoryQuery(mode), failure, id = "cycle_id",
                more = session.adminText("billing.cycles.loadOlder"), page = {
                    OrgFeedPage(it.obj("data").rows("cycles"), it.obj("data").text("next_cursor"))
                }) { cycles -> CycleList(session, cycles) { selected = it } }
        }
    }
    selected?.let { cycle ->
        NessieSheet(cycle.obj("period").text("month"), isPresented = true, onClose = { selected = null },
            size = NessieSheetSize.Large) { Cycle(session, cycle.text("cycle_id"), mode) }
    }
}

@Composable
private fun CycleList(session: AdminSession, cycles: List<JSONObject>, open: (JSONObject) -> Unit) {
    if (cycles.isEmpty()) NessieEmptyState(session.adminText("billing.cycles.empty"), icon = NessieIconName.Calendar)
    else NessieSection(footer = OrgBillings.historyIntro(session, session.adminText("billing.cycles.intro"))) {
        for (cycle in cycles) key(cycle.text("cycle_id")) {
            val due = if (cycle.text("state") == "voided") emptyList()
                else cycle.rows("totals").map { it.obj("total_due").text("display") }
            NessieListRow(cycle.obj("period").text("month") + " · " + cycleScope(session, cycle),
                subtitle = (listOf(cycleState(session, cycle)) + due).joinToString(" · "),
                accessory = NessieRowAccessory.Chevron, onClick = { open(cycle) })
        }
    }
}

private fun cycleState(session: AdminSession, cycle: JSONObject): String = when (cycle.text("state")) {
    "open_preview" -> session.adminText("billing.cycles.openPreview")
    "pending_reconciliation" -> session.adminText("billing.cycles.pendingReconciliation")
    "finalized" -> session.adminText("billing.cycles.finalized")
    "adjusted" -> session.adminText("billing.cycles.adjusted")
    else -> session.adminText("billing.cycles.voided")
}

private fun cycleScope(session: AdminSession, cycle: JSONObject): String =
    if (cycle.obj("scope").text("cycle_scope") == "team") session.adminText("billing.cycles.team")
    else session.adminText("billing.cycles.organisation")

@Composable
private fun Cycle(session: AdminSession, id: String, mode: String) = OrgLoaded(session,
    OrgBillings.path(session, "/cycles/detail?cycle_id=" + adminQuery(id)) + orgHistoryQuery(mode),
    session.adminText("billing.cycles.unavailable")) { answer, _ ->
    val cycle = answer.obj("data")
    val period = cycle.obj("period")
    val voided = cycle.text("state") == "voided"
    NessieSection {
        NessieListRow(cycleState(session, cycle), subtitle = cycleScope(session, cycle) + " · " +
            OrgFormat.utcDay(session, period.text("starts_at")) + " – " +
            OrgFormat.utcDay(session, period.text("ends_at")) + " UTC",
            leading = NessieRowLeading.Icon(NessieIconName.Calendar), subtitleLines = 3)
        for (total in cycle.rows("totals")) key(total.text("currency")) { Totals(session, total, voided) }
    }
    if (voided) OrgNote(session.adminText("billing.cycles.voidedNoDue"))
    SubscriptionLines(session, cycle.rows("subscription_lines"), voided)
    UsageLines(session, cycle.rows("usage_lines"), voided)
    Credits(session, cycle.obj("credits"), voided)
    Documents(session, cycle, voided, mode)
    val adjustments = cycle.rows("adjustments").joinToString(" · ") { it.obj("customer_amount").text("display") }
    if (adjustments.isNotEmpty()) NessieSection {
        NessieListRow(session.adminText("billing.cycles.adjustments"), subtitle = adjustments, subtitleLines = 6)
    }
}

@Composable
private fun Totals(session: AdminSession, total: JSONObject, voided: Boolean) {
    fun shown(name: String) = total.obj(name).text("display")
    if (!voided) NessieListRow(session.adminText("billing.cycles.totals", "subscription" to shown("subscription"),
        "usage" to shown("usage_charge"), "credits" to shown("credits_applied"), "due" to shown("total_due"),
        "paid" to shown("total_paid"), "outstanding" to shown("outstanding")), titleLines = 6)
    val owed = shown("customer_credit_due")
    if (owed.isNotEmpty()) NessieListRow(session.adminText("billing.cycles.customerCreditDue", "amount" to owed))
}

@Composable
private fun SubscriptionLines(session: AdminSession, lines: List<JSONObject>, voided: Boolean) {
    if (lines.isEmpty()) return
    NessieSection(title = if (voided) session.adminText("billing.cycles.historicalSubscription")
        else session.adminText("billing.cycles.subscription")) {
        for (line in lines) key(line.id) {
            NessieListRow(line.text("label"), subtitle = (listOf(seatTerms(session, line)) +
                line.rows("intervals").map { interval(session, it) }).joinToString("\n"),
                accessory = NessieRowAccessory.Value(line.obj("customer_charge").text("display")),
                subtitleLines = 20)
        }
    }
}

private fun seatTerms(session: AdminSession, line: JSONObject): String {
    val price = "price" to line.obj("unit_price").text("display")
    if (line.text("charge_basis") != "per_seat") return session.adminText("billing.cycles.flatTerms", price)
    return session.adminText("billing.cycles.seatTerms", price,
        "quantity" to OrgFormat.number(session, line.orgNumber("quantity") ?: 0.0),
        "policy" to if (line.text("seat_policy") == "fixed") session.adminText("billing.cycles.fixedSeats")
            else session.adminText("billing.cycles.automaticSeats"),
        "timing" to if (line.text("seat_timing") == "prorated") session.adminText("billing.cycles.prorated")
            else session.adminText("billing.cycles.fullMonth"))
}

private fun interval(session: AdminSession, interval: JSONObject): String =
    session.adminText("billing.cycles.interval",
        "quantity" to OrgFormat.number(session, interval.orgNumber("quantity") ?: 0.0),
        "start" to OrgFormat.utcDay(session, interval.text("starts_at")),
        "end" to OrgFormat.utcDay(session, interval.text("ends_at"))) + " UTC"

@Composable
private fun UsageLines(session: AdminSession, lines: List<JSONObject>, voided: Boolean) {
    if (lines.isEmpty()) return
    NessieSection(title = if (voided) session.adminText("billing.cycles.historicalUsageCharges")
        else session.adminText("billing.cycles.usageCharges")) {
        for (line in lines) key(line.id) {
            NessieListRow(line.text("label"), subtitle = consumed(session, line.text("credits_consumed"), voided),
                accessory = NessieRowAccessory.Value(line.obj("customer_charge").text("display")
                    .ifEmpty { session.adminText("billing.cycles.chargeUnconfirmed") }), subtitleLines = 3)
        }
    }
}

private fun consumed(session: AdminSession, credits: String, voided: Boolean): String {
    val amount = "amount" to if (credits.isEmpty()) session.adminText("billing.cycles.pending")
        else OrgFormat.decimal(session, credits)
    return if (voided) session.adminText("billing.cycles.historicalCredits", amount)
        else session.adminText("billing.cycles.credits", amount)
}

@Composable
private fun Credits(session: AdminSession, credits: JSONObject, voided: Boolean) = NessieSection {
    val opening = credits.text("opening_balance")
    val closing = credits.text("closing_balance")
    NessieListRow(consumed(session, credits.text("consumed"), voided),
        leading = NessieRowLeading.Icon(NessieIconName.Credits))
    if (opening.isNotEmpty()) NessieListRow(session.adminText("billing.cycles.openingBalance",
        "amount" to OrgFormat.decimal(session, opening)))
    if (closing.isNotEmpty()) NessieListRow(session.adminText("billing.cycles.closingBalance",
        "amount" to OrgFormat.decimal(session, closing)))
}

@Composable
private fun Documents(session: AdminSession, cycle: JSONObject, voided: Boolean, mode: String) {
    val documents = cycle.rows("documents")
    val opener = rememberOrgFileOpener(session)
    if (documents.isEmpty() && voided) return
    NessieSection(title = session.adminText("billing.cycles.documents")) {
        if (documents.isEmpty()) NessieListRow(session.adminText("billing.cycles.noDocuments"))
        for (document in documents) key(document.text("document_id")) {
            val id = document.text("document_id")
            val format = document.text("format")
            val ready = document.text("state") == "available" && document.optJSONObject("download_action") != null
            NessieListRow(listOf(documentKind(session, document), document.text("number"))
                .filter(String::isNotEmpty).joinToString(" · "), subtitle = when {
                !ready -> session.adminText("billing.cycles.pending")
                opener.running == id -> session.adminText("billing.cycles.downloading")
                else -> session.adminText("billing.cycles.download", "format" to format.uppercase())
            }, leading = if (ready) NessieRowLeading.Icon(NessieIconName.Download, NessieTone.Accent)
                else NessieRowLeading.Icon(NessieIconName.Clock), onClick = if (!ready) null else ({
                val body = orgBody("cycle_id" to cycle.text("cycle_id"), "document_id" to id)
                if (mode.isNotEmpty()) body.put("billing_mode", mode)
                opener.open(id, "billing-${cycle.obj("period").text("month")}-${document.text("kind")}.$format",
                    if (format == "csv") "text/csv" else "application/pdf",
                    OrgBillings.BASE + "/cycles/download", body)
            }))
        }
    }
    if (opener.failed != null) OrgNote(session.adminText("billing.cycles.downloadError"), NessieTone.Danger)
}

private fun documentKind(session: AdminSession, document: JSONObject): String = when (document.text("kind")) {
    "monthly_invoice" -> session.adminText("billing.cycles.monthly_invoice")
    "top_up_invoice" -> session.adminText("billing.cycles.top_up_invoice")
    "credit_note" -> session.adminText("billing.cycles.credit_note")
    else -> session.adminText("billing.cycles.usage_breakdown")
}
