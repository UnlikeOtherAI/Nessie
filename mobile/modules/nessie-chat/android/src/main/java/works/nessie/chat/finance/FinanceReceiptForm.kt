package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import works.nessie.ui.*

@Composable
internal fun FinanceReceiptForm(
    session: PageSession, actions: PageActions, sessionId: String, row: JSONObject?,
    current: () -> Boolean, saved: (String) -> Unit,
) {
    val context = LocalContext.current
    val key = session.uri.getQueryParameter("draft")
    val store = remember { ReceiptStore(context, session.route, sessionId,
        if (row == null) key else row.id + ":" + row.getInt("revision")) }
    val files = LocalFinanceFiles.current
    var draft by remember { mutableStateOf(ReceiptDraft.initial(key, row)) }
    var loaded by remember { mutableStateOf(false) }
    var finished by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }
    var scanKey by remember { mutableStateOf("cash.scanConsent") }
    val ready = loaded && !finished && !files.busy && actions.busy == null

    LaunchedEffect(store) {
        try { store.read()?.let { draft = it } }
        catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { failure = "employee.deviceDraft" }
        loaded = true
    }
    LaunchedEffect(files.selection, ready) {
        val original = files.selection
        if (ready && original != null && row == null && !draft.uncertain) {
            draft = draft.replace(original)
            files.selection = null
            scanKey = "cash.scanConsent"
            failure = null
        }
    }
    LaunchedEffect(draft, ready) {
        if (!ready) return@LaunchedEffect
        try { store.write(draft) }
        catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { failure = "employee.deviceDraft" }
    }

    suspend fun finish(id: String) {
        require(financeId(id))
        finished = true
        store.write(null)
        if (session.active()) saved(id)
    }
    fun checkOutcome() {
        if (!current() || !ready) return
        actions.submit("lookup", session.finance("cash.unavailable")) {
            val result = session.get("$FINANCE_API/$OWN_RECEIPTS/requests/" + draft.key)
            require(result.has("receipt"))
            if (result.isNull("receipt")) draft = draft.copy(uncertain = false)
            else finish(result.getJSONObject("receipt").id)
        }
    }
    fun submit() {
        if (!current() || !ready || draft.uncertain) return
        val facts = draft.facts()
        if (facts == null) { failure = "cash.invalid"; return }
        failure = null
        actions.submitRecovering("send", { error ->
            val message = financeFailure(error)
            if (message != "employee.uncertain") draft = draft.copy(uncertain = false)
            session.finance(message)
        }) {
            val body = JSONObject().put("facts", facts)
            if (row != null) {
                session.post("$FINANCE_API/$OWN_RECEIPTS/" + row.id + "/resend", body.put("revision", row.getInt("revision")))
                finish(row.id)
            } else {
                val file = requireNotNull(draft.source)
                draft = draft.copy(uncertain = true)
                store.write(draft)
                val request = withContext(Dispatchers.Default) { body.put("key", draft.key).put("source", file.wire()) }
                if (current()) finish(session.post("$FINANCE_API/$OWN_RECEIPTS", request).id)
            }
        }
    }
    fun scan(source: ReceiptSource) {
        if (!current() || !ready) return
        scanKey = "cash.scanState.reading"
        actions.submitRecovering("scan", { error ->
            scanKey = if ((error as? PageFailure)?.detail?.text("code") == "FINANCE_CASH_RECEIPT_CREDITS")
                "cash.receiptCredits" else "cash.scanState.manual"
            session.finance(scanKey)
        }) {
            val input = withContext(Dispatchers.Default) { source.wire() }
            val facts = session.financeRead("$OWN_RECEIPTS/scan", input).obj("facts")
            if (draft.source === source) {
                if (facts.text("supplier").isEmpty() && facts.text("date").isEmpty() && facts.isNull("money")) {
                    scanKey = "cash.scanState.manual"
                } else {
                    draft = draft.fill(facts)
                    scanKey = "cash.scanState.review"
                }
            }
        }
    }
    NessiePageMargin {
        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
            if (!loaded) NessieSpinner(label = session.finance("cash.loading"))
            else if (draft.uncertain && actions.busy != "send") {
                NessieNotice(session.finance("employee.uncertain"), tone = NessieTone.Warning)
                NessieButton(session.finance("employee.check"), ::checkOutcome, enabled = ready,
                    variant = NessieButtonVariant.Primary, fullWidth = true)
            } else {
                if (row == null) {
                    NessieButton(session.finance("cash.photographReceipt"), { files.photograph() },
                        fullWidth = true, enabled = ready)
                    NessieButton(session.finance("cash.chooseOriginal"), { files.pick() }, fullWidth = true, enabled = ready)
                    draft.source?.let { file ->
                        NessieAttachmentPill(file.name)
                        if (file.mime != "application/xml") FinanceOriginalPreview(session, file)
                        if (file.mime != "application/xml") {
                            NessieText(session.finance(scanKey))
                            if (scanKey != "cash.scanState.review") {
                                NessieButton(session.finance("cash.scanDetails"), { scan(file) }, enabled = ready)
                            }
                        }
                    }
                }
                if (row != null || draft.source != null) {
                    ReceiptFields(session, draft, ready) { field, value -> draft = draft.edit(field, value) }
                    NessieButton(session.finance("employee.submit"), ::submit, variant = NessieButtonVariant.Primary,
                        enabled = ready, fullWidth = true, isLoading = actions.busy == "send")
                }
            }
            failure?.let { NessieErrorState(session.finance(it), layout = NessieStateLayout.Inline) }
        }
    }
}

@Composable
private fun ReceiptFields(
    session: PageSession, draft: ReceiptDraft, enabled: Boolean, change: (String, String) -> Unit,
) {
    val format = remember { SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply { isLenient = false } }
    for (field in listOf("merchant", "date", "amount", "vatAmount", "description")) {
        val label = session.finance("cash.$field")
        NessieFormField(label, isRequired = field in setOf("date", "amount", "description")) {
            if (field == "date") {
                val value = runCatching { format.parse(draft[field]) }.getOrNull() ?: Date()
                if (draft[field].isEmpty()) {
                    NessieButton(session.finance("cash.choose"), { change(field, format.format(value)) },
                        fullWidth = true, enabled = enabled)
                } else {
                    LocalDateTimeRow(session.copy, label, value, { if (enabled) change(field, format.format(it)) })
                }
            } else {
                NessieTextField(draft[field], { change(field, it) }, label, enabled = enabled)
            }
        }
    }
    NessieFormField(session.finance("cash.currency"), isRequired = true) {
        NessieSelect(session.finance("cash.choose"), draft["currency"], { change("currency", it) },
            receiptCurrencies.map { NessieOption(it, it) }, enabled = enabled)
    }
    NessieFormField(session.finance("employee.whoPaid"), isRequired = true) {
        NessieSelect(session.finance("cash.choose"), draft["paidBy"], { change("paidBy", it) },
            listOf(NessieOption("employee", session.finance("employee.personal")),
                NessieOption("company", session.finance("employee.company"))), enabled = enabled)
    }
}
