package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun CashEditor(session: PageSession) {
    val actions = rememberActions()
    val path = session.uri.pathSegments
    val accountId = path.getOrNull(4)?.takeIf { it != "edit" }?.lowercase()
    val action = path.last()
    FinanceScreen(session, session.cashText("action." + action), actions) {
        FinanceRead(session, actions, {
            if (accountId == null) session.cashPage(path[3])
            else session.cashPage("transactions", filters = mapOf("accountId" to accountId))
        }) { page, current ->
            CashEditorContent(session, action, page, actions, current)
        }
    }
}

@Composable
private fun CashEditorContent(
    session: PageSession, action: String, page: JSONObject, actions: PageActions, current: () -> Boolean,
) {
    val context = LocalContext.current
    val operation = remember { FinanceOperation(context, session.route) }
    var draft by remember { mutableStateOf(CashEntry.initial(action, page)) }
    var saved by remember { mutableStateOf<String?>(null) }
    var duplicate by remember { mutableStateOf<String?>(null) }
    var uncertain by remember { mutableStateOf<String?>(null) }
    val start = remember { draft }
    FinanceUnsaved(saved == null && uncertain == null && draft != start)
    val command = draft.command()
    val enabled = actions.busy == null && uncertain == null && saved == null
    fun update(value: CashEntry) {
        if (enabled && current()) {
            draft = value
            actions.clearError()
            duplicate = null
        }
    }
    fun submit() {
        if (!enabled || !current() || !draft.allowed(page) || command == null) return
        var request: String? = null
        actions.submitRecovering("cash", { error ->
            val failure = error as? PageFailure
            val message = cashFailure(error)
            if (message == "employee.uncertain") uncertain = request
            val conflict = failure?.details
            if (action == "supplier" && message in listOf("cash.duplicateSupplier", "cash.supplierReferenceConflict")
                && conflict != null && conflict.text("organizationId") == session.route.organization &&
                conflict.text("teamId") == session.route.team && financeId(conflict.text("supplierId"))) {
                duplicate = conflict.text("supplierId")
            }
            session.finance(message)
        }) {
            val result = operation.submit(session, "cash", command, current, reserved = { request = it }) {
                financeId(it.text("resultId"))
            }
            val area = when (action) {
                "entry", "transfer" -> "transactions"
                "supplier" -> "suppliers"
                else -> "accounts"
            }
            saved = CASH_ROOT + area + "/" + result.text("resultId")
            if (current()) session.open(requireNotNull(saved))
        }
    }
    NessiePageMargin {
        when {
            saved != null -> {
                NessieNotice(session.cashText("saved"), tone = NessieTone.Success)
                NessieButton(session.cashText("operationOpen"), { if (current()) session.open(requireNotNull(saved)) })
            }
            uncertain != null -> {
                NessieButton(session.cashText("operationLookup"), {
                    if (current()) session.open(CASH_ROOT + "operations?key=" + uncertain)
                }, fullWidth = true)
            }
            !draft.allowed(page) -> NessieErrorState(session.cashText(if (page.getBoolean("write")) "conflict" else "denied"),
                onRetry = actions::refresh)
            else -> {
                CashEditorFields(session, draft, enabled, ::update)
                duplicate?.let { id ->
                    NessieButton(session.cashText("openExistingSupplier"), {
                        if (current()) session.open(CASH_ROOT + "suppliers/" + id)
                    }, fullWidth = true)
                }
                NessieButton(session.cashText("action." + action), ::submit, variant = NessieButtonVariant.Primary,
                    fullWidth = true, enabled = command != null && enabled, isLoading = actions.busy != null)
            }
        }
    }
}

@Composable
internal fun CashEditorFields(session: PageSession, draft: CashEntry, enabled: Boolean, update: (CashEntry) -> Unit,
    mode: String = "",
) {
    val template = mode in listOf("createTemplate", "editTemplate")
    val schedule = mode in listOf("schedule", "editSchedule", "postScheduled")
    val pickAccounts = mode != "editSchedule" && mode != "postScheduled"
    val action = draft.action
    @Composable fun field(name: String, required: Boolean = true, currency: String = "") {
        val label = session.cashText(name) + if (currency.isNotEmpty()) " ($currency)" else ""
        NessieFormField(label, isRequired = required) {
            NessieTextField(draft[name], { update(draft.change(name, it)) }, label, enabled = enabled)
        }
    }
    @Composable fun date() = FinanceDayInput(session, session.cashText("date"), draft["date"],
        { update(draft.change("date", it)) }, enabled = enabled)
    draft.fixed?.let { NessieNotice(it.text("title")) }
    when (action) {
        "account" -> {
            field("name")
            NessieFormField(session.cashText("currency"), isRequired = true) {
                NessieSelect(session.cashText("choose"), draft["currency"], { update(draft.change("currency", it)) },
                    receiptCurrencies.map { NessieOption(it, it) }, enabled = enabled)
            }
            date()
            field("opening")
        }
        "supplier" -> {
            field("name")
            field("reference", false)
            NessieNotice(session.cashText("supplierReferenceHelp"))
        }
        "renameAccount" -> field("name")
        "archiveAccount" -> NessieNotice(session.cashText("archiveHint"))
        "entry", "transfer" -> {
            if (pickAccounts && draft.fixed == null) CashRecordChoice(session, "account", "accounts", draft.account, enabled, required = true) {
                update(draft.pick("account", it))
            }
            if (pickAccounts && action == "transfer" && draft.account != null) {
                CashRecordChoice(session, "destination", "accounts", draft.picks["destination"], enabled,
                    required = true, exclude = draft.account?.id) { update(draft.pick("destination", it)) }
            }
            if (!template && mode != "postScheduled") date()
            field("description")
            field("amount", required = !template, currency = draft.source)
            if (action == "entry") {
                NessieNotice(session.cashText("signedHint"))
                if (!schedule) CashRecordChoice(session, "supplier", "suppliers", draft.picks["supplier"], enabled) {
                    update(draft.pick("supplier", it))
                }
                if (!schedule && !template) CashRecordChoice(session, "receipt", "receipts", draft.picks["receipt"], enabled) {
                    update(draft.pick("receipt", it))
                }
                if (template || mode == "use") {
                    FinanceRead(session, rememberActions(), { session.financeRead("cash/labels") }) { data, valid ->
                        val labels = data.rows("labels").filter { it.text("group") == "category" && !it.optBoolean("archived") }
                        val options = labels.map { NessieOption(it.id, it.text("name")) }
                        NessieFormField(session.cashText("category")) {
                            NessieSelect(session.cashText("choose"), draft["category"], { update(draft.change("category", it)) },
                                listOf(NessieOption("", session.cashText("none"))) + options, enabled = enabled && valid())
                        }
                    }
                }
            } else if (!template) {
                if (draft.foreign) {
                    field("receivedAmount", currency = draft.target)
                    NessieNotice(session.cashText("receivedAmountHelp"))
                }
                field("feeAmount", false, draft.source)
            }
        }
    }
}

internal fun cashFailure(error: Exception): String {
    val code = (error as? PageFailure)?.detail?.text("code")
    val key = when (code) {
        "FINANCE_CASH_DUPLICATE_SUPPLIER" -> "duplicateSupplier"
        "FINANCE_CASH_SUPPLIER_REFERENCE_CONFLICT" -> "supplierReferenceConflict"
        "FINANCE_CASH_DUPLICATE_RECEIPT" -> "duplicateReceipt"
        "FINANCE_CASH_RECEIPT_LINE_TOTAL" -> "receiptLineTotal"
        "FINANCE_CASH_RECEIPT_FILE" -> "receiptFile"
        "FINANCE_CASH_RECEIPT_UPGRADE_REQUIRED" -> "receiptLines.upgradeRequired"
        "FINANCE_CASH_MATCHED_RECEIPT" -> "matchedReceipt"
        "FINANCE_CASH_RECEIPT_CURRENCY" -> "receiptCurrency"
        "STORAGE_QUOTA_EXCEEDED", "FINANCE_CASH_STORAGE_QUOTA" -> "storageQuota"
        "FINANCE_CASH_RECEIPT_CREDITS" -> "receiptCredits"
        "FINANCE_CASH_CLOSED_PERIOD" -> "closedPeriod"
        "FINANCE_CASH_ACCOUNT_ARCHIVED" -> "accountArchived"
        "FINANCE_CASH_ACCOUNT_HAS_SCHEDULES" -> "accountHasSchedules"
        "FINANCE_CASH_MATCHED_ENTRY" -> "matchedEntry"
        "FINANCE_CASH_REVERSED_ENTRY" -> "reversedEntry"
        "FINANCE_CASH_NOT_FOUND" -> "recordMissing"
        else -> return financeFailure(error)
    }
    return "cash." + key
}
