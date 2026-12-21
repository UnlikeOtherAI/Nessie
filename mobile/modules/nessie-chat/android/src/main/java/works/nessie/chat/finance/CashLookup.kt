package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun CashLookup(session: PageSession) {
    val actions = rememberActions()
    val context = LocalContext.current
    val operations = remember { FinanceOperation(context, session.route) }
    val initial = session.uri.getQueryParameter("key")?.lowercase()?.takeIf(::financeId)
    var input by remember { mutableStateOf(initial.orEmpty()) }
    var requested by remember { mutableStateOf(initial) }
    var version by remember { mutableIntStateOf(0) }
    FinanceScreen(session, session.cashText("operationLookup"), actions) {
        FinanceRead(session, actions, {
            session.financeRead("cash/operations/capability").getBoolean("available")
        }) { available, current ->
            NessiePageMargin {
                if (!available) {
                    NessieNotice(session.cashText("operationUnavailable"))
                } else {
                    val label = session.cashText("operationKey")
                    NessieFormField(label, isRequired = true) {
                        NessieTextField(input, { input = it.take(80); requested = null }, label)
                    }
                    val value = input.trim().lowercase()
                    if (value.isNotEmpty() && !financeId(value)) NessieNotice(session.cashText("operationInvalid"))
                    NessieButton(session.cashText("search"), {
                        if (current()) { requested = value; version++ }
                    }, variant = NessieButtonVariant.Primary, fullWidth = true, enabled = financeId(value))
                    if (requested == null) {
                        for (id in remember { operations.outstanding() }) {
                            NessieButton(label + " · " + id, {
                                if (current()) { input = id; requested = id }
                            }, fullWidth = true)
                        }
                    }
                    requested?.let { id ->
                        key(id, version) { CashLookupResult(session, id, operations, current) }
                    }
                }
            }
        }
    }
}

@Composable
private fun CashLookupResult(session: PageSession, id: String, operations: FinanceOperation, allowed: () -> Boolean) {
    FinanceRead(session, rememberActions(), {
        check(allowed() && financeId(id))
        try {
            val result = session.financeRead("cash/operations/" + id)
            require(result.text("key") == id && parseTime(result.text("committedAt")) != null &&
                financeId(result.obj("effect").obj("target").id))
            if (allowed()) operations.mark(id, false)
            result
        } catch (error: PageFailure) {
            if (error.code == "HTTP_404") JSONObject() else throw error
        }
    }) { result, valid ->
        if (!result.has("committedAt")) NessieNotice(session.cashText("operationUnavailable"))
        else {
            val date = session.copy.date(result.text("committedAt"))
            NessieNotice(session.finance("cash.operationRecorded", "date" to date), tone = NessieTone.Success)
            cashRecord(result.obj("effect").obj("target"))?.let { path ->
                NessieButton(session.cashText("operationOpen"), { if (valid() && allowed()) session.open(path) }, fullWidth = true)
            }
        }
    }
}

internal fun cashRecord(target: JSONObject): String? {
    if (!financeId(target.id)) return null
    val id = target.id
    return when (target.text("kind")) {
        "account" -> CASH_ROOT + "accounts/" + id
        "entry" -> CASH_ROOT + "transactions/" + id
        "receipt" -> CASH_ROOT + "receipts/" + id
        "supplier" -> CASH_ROOT + "suppliers/" + id
        "bankLine" -> CASH_ROOT + "reconciliation/" + id
        "statement" -> CASH_ROOT + "reconciliation/" + id + "?tab=statements"
        "bill" -> target.text("supplierId").takeIf(::financeId)?.let { CASH_ROOT + "suppliers/" + it + "?bill=" + id }
        "schedule" -> CASH_ROOT + "schedules/" + id
        "template" -> CASH_ROOT + "templates/" + id
        "settings" -> "/admin/finance?section=reporting"
        else -> null
    }
}
