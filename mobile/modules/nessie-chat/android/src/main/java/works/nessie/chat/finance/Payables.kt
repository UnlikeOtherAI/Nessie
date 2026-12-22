package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal const val SUPPLIER_ROOT = CASH_ROOT + "suppliers/"
internal fun PageSession.payable(key: String) = finance("payables.$key")

internal class PayableAddress(val session: PageSession) {
    val path = requireNotNull(session.uri.path)
    val supplier = session.uri.lastPathSegment?.takeUnless { it == "bills" }?.lowercase().orEmpty()
    val params = session.uri.queryParameterNames.associateWith { session.uri.getQueryParameter(it).orEmpty() }
    val billId = params["bill"]?.lowercase().orEmpty()
    val page = params["page"]?.toIntOrNull() ?: 1
    val since = params["since"].orEmpty()
    val until = params["until"].orEmpty()

    suspend fun read(): JSONObject {
        val unpaid = supplier.isEmpty()
        val fields = if (unpaid) mapOf("since" to since, "until" to until) else mapOf("supplierId" to supplier, "billId" to billId)
        val name = if (unpaid) "cash/payables/unpaid" else "cash/payables"
        val data = session.financeRead(clientsQuery(name, fields.filterValues { it.isNotEmpty() } + ("page" to page.toString())))
        require(data.optJSONArray("bills") != null && data.optJSONArray("balances") != null && data.getInt("count") >= 0)
        if (unpaid) {
            val last = maxOf(1, ((data.getLong("count") + 24) / 25).toInt())
            require(data.getInt("page") == minOf(last, page) && data.text("since") == since &&
                data.text("until") == until && data.isNull("selectedBill"))
        } else {
            require(financeId(supplier) && data.obj("supplier").id == supplier && data.getInt("page") == page &&
                data.opt("write") is Boolean && data.obj("selectedBill").id == billId)
        }
        return data
    }
}

@Composable
internal fun Payables(session: PageSession) {
    val actions = rememberActions()
    val address = remember(session) { PayableAddress(session) }
    var edit by remember { mutableStateOf<PayableDraft?>(null) }
    FinanceScreen(session, session.payable(if (address.supplier.isEmpty()) "unpaidBills" else "bills"), actions) {
        FinanceRead(session, actions, { address.read() }) { data, current ->
            val open: (String) -> Unit = { if (current()) session.open(it) }
            val bill = data.obj("selectedBill")
            val draft = edit
            if (draft != null) {
                if (draft.allowed(data)) {
                    PayableForm(session, draft, { edit = it }, current) { id ->
                        edit = null
                        if (bill.id.isEmpty() || address.page > 1) open(address.path + "?bill=" + bill.id.ifEmpty { id })
                        else actions.refresh()
                    }
                } else NessiePageMargin {
                    NessieButton(session.payable("reviewUpdatedBill"), { edit = null; actions.refresh() })
                }
            } else {
                if (address.supplier.isEmpty()) PayableFilters(address, open)
                else PayableProposals(address, bill, data.optBoolean("write"), current, actions::refresh)
                val start: (PayableDraft) -> Unit = { if (current()) edit = it }
                if (bill.id.isEmpty()) PayableList(address, data, open, start)
                else PayableDetails(address, data, open, start)
                val page = data.getInt("page")
                val total = if (bill.id.isEmpty()) data.optInt("count") else bill.optInt("adjustmentCount")
                fun jump(next: Int) = open(clientsQuery(address.path, address.params + ("page" to next.toString())))
                NessiePageMargin { NessiePager(page, page * 25 < total, { jump(page - 1) }, { jump(page + 1) }) }
            }
        }
    }
}

@Composable
private fun PayableFilters(address: PayableAddress, open: (String) -> Unit) {
    val session = address.session
    var since by remember { mutableStateOf(address.since) }
    var until by remember { mutableStateOf(address.until) }
    val detail = session.filterPeriod(address.params["since"], address.params["until"])
    var showing by remember { mutableStateOf(false) }
    NessiePageMargin {
        NessieDisclosure(session.finance("financeHelp.terms.filters"), showing, { showing = it }, detail = detail) {
            FinanceDayInput(session, session.cashText("from"), since, { since = it }, required = false)
            FinanceDayInput(session, session.cashText("to"), until, { until = it }, required = false)
            NessieButton(session.cashText("search"), {
                open(clientsQuery(address.path, mapOf("since" to since, "until" to until,
                    "entityId" to address.params["entityId"])))
            }, enabled = until.isEmpty() || since <= until)
            NessieButton(session.finance("operations.audit.clearFilters"), {
                open(clientsQuery(address.path, "entityId" to address.params["entityId"].orEmpty()))
            })
        }
    }
}

@Composable
private fun PayableList(
    address: PayableAddress, data: JSONObject, open: (String) -> Unit, edit: (PayableDraft) -> Unit,
) {
    val session = address.session
    val supplier = data.obj("supplier")
    val locale = session.copy.locale
    NessieSection(title = supplier.text("name").ifEmpty { session.payable("outstanding") }) {
        if (address.supplier.isEmpty()) FinanceLink(session.finance("menu.suppliers"), CASH_ROOT + "suppliers", open)
        else if (supplier.text("reference").isNotEmpty()) NessieValueRow(session.cashText("reference"), supplier.text("reference"))
        for (balance in data.rows("balances")) NessieValueRow(session.payable("outstanding"), financeAmount(balance, locale))
        if (address.supplier.isNotEmpty() && data.optBoolean("write")) {
            NessieButton(session.payable("bill"), { edit(PayableDraft("bill", address.supplier, JSONObject())) }, fullWidth = true)
        }
    }
    val rows = data.rows("bills")
    if (rows.isEmpty()) NessiePageMargin { NessieNotice(session.cashText("empty")) }
    else NessieSection(title = session.payable("billsTab")) {
        for (row in rows) {
            val name = listOf(row.text("supplierName"), row.text("reference")).filter(String::isNotEmpty).joinToString(" · ")
            val owner = address.supplier.ifEmpty { row.text("supplierId") }
            val status = if (!row.isNull("voidedOn")) session.cashText("voided")
                else session.payable("outstanding") + " " + financeAmount(row.obj("due"), locale)
            val facts = listOf(financeDay(row.text("dueOn"), locale), financeAmount(row.obj("total"), locale), status)
            NessieListRow(name, subtitle = facts.joinToString(" · "), accessory = NessieRowAccessory.Chevron,
                onClick = { open(SUPPLIER_ROOT + owner + "?bill=" + row.id) })
        }
    }
}

@Composable
private fun PayableDetails(
    address: PayableAddress, data: JSONObject, open: (String) -> Unit, edit: (PayableDraft) -> Unit,
) {
    val session = address.session
    val locale = session.copy.locale
    val bill = data.obj("selectedBill")
    val write = data.optBoolean("write")
    @Composable fun action(name: String, adjustment: JSONObject = JSONObject()) {
        val draft = PayableDraft(name, address.supplier, bill, adjustment)
        NessieButton(session.payable(draft.title), { edit(draft) }, fullWidth = true)
    }
    NessieSection(title = bill.text("reference")) {
        FinanceLink(data.obj("supplier").text("name"), address.path, open)
        NessieValueRow(session.payable("issuedOn"), financeDay(bill.text("issuedOn"), locale))
        NessieValueRow(session.payable("dueOn"), financeDay(bill.text("dueOn"), locale))
        NessieValueRow(session.cashText("amount"), financeAmount(bill.obj("total"), locale))
        NessieValueRow(session.payable("outstanding"), financeAmount(bill.obj("due"), locale))
        if (!bill.isNull("voidedOn")) NessieValueRow(session.cashText("voided"), financeDay(bill.text("voidedOn"), locale))
        if (!bill.isNull("sourceReceiptId")) FinanceLink(session.payable("source"),
            CASH_ROOT + "receipts/" + bill.text("sourceReceiptId"), open)
        if (write && bill.obj("due").text("amount").toBigDecimalOrNull()?.signum() == 1) {
            action("payment")
            action("credit")
        }
        if (write && bill.optBoolean("canVoid")) action("voidBill")
    }
    val rows = bill.rows("adjustments")
    NessieSection(title = session.payable("activity")) {
        if (rows.isEmpty()) NessieNotice(session.cashText("empty"))
        for (item in rows) {
            val kind = item.text("kind")
            val name = if (!item.optBoolean("allocation")) kind else if (kind == "reversal") "detachedDebit" else "linkedDebit"
            val parts = listOf(session.payable("kind.$name"), financeDay(item.text("date"), locale),
                financeAmount(item.obj("money"), locale), item.text("reversesReference"))
            NessieListRow(item.text("reference"), subtitle = parts.filter(String::isNotEmpty).joinToString(" · "))
            if (!item.isNull("entryId")) FinanceLink(session.payable("openMovement"),
                CASH_ROOT + "transactions/" + item.text("entryId"), open)
            if (write && item.optBoolean("canReverse")) action(if (kind == "credit") "reverseCredit" else "reversal", item)
        }
    }
}
