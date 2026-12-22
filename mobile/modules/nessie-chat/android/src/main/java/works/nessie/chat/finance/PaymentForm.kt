package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.*
import org.json.JSONObject
import works.nessie.ui.*
import java.util.UUID

@Composable
internal fun PaymentAction(order: PaymentOrder, journal: PaymentJournal, current: () -> Boolean) {
    if (!order.book.allows(order.action.action)) return
    val session = order.book.session
    var editing by remember(order.key) { mutableStateOf(false) }
    if (editing && journal.available) {
        key(order.key) { PaymentForm(order, journal, current) }
        NessiePageMargin { NessieButton(session.draftText("cancel"), { editing = false }, enabled = !journal.busy) }
    } else NessiePageMargin {
        NessieButton(session.payment("actions." + order.action.action), { if (current()) editing = true }, enabled = journal.available)
    }
}

private class PaymentBuffer(private val store: FinanceDeviceStore, private val scope: CoroutineScope) {
    var input by mutableStateOf<JSONObject?>(null)
        private set
    var storage by mutableStateOf("")
        private set
    var saving by mutableStateOf(false)
        private set
    private var previous: ByteArray? = null
    private var writer: Job? = null

    suspend fun restore(order: PaymentOrder, journal: PaymentJournal) {
        try {
            require(order.book.sessionId.isNotEmpty())
            val bytes = store.read()
            previous = bytes
            if (bytes != null) {
                val saved = JSONObject(String(bytes, Charsets.UTF_8))
                require(financeId(saved.text("draft")) && saved.text("scope") == order.key)
                if (!journal.committed(saved.text("draft"))) {
                    input = saved
                    return
                }
            }
            input = JSONObject().put("draft", UUID.randomUUID().toString()).put("scope", order.key)
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { storage = "storage" }
    }

    fun change(name: String, next: Any?) {
        if (storage.isNotEmpty()) return
        // An unchanged field can keep its callback across edits to other fields.
        // Always patch the latest draft, including changes still being persisted.
        val value = input?.draftSet(name, next) ?: return
        input = value
        saving = true
        val before = writer
        writer = scope.launch(start = CoroutineStart.UNDISPATCHED) {
            withContext(NonCancellable) {
                before?.join()
                if (storage.isEmpty()) try {
                    val bytes = value.toString().toByteArray()
                    store.write(bytes, compare = true, expected = previous)
                    previous = bytes
                    if (value === input) saving = false
                } catch (error: Exception) {
                    storage = if ((error as? DraftStateError)?.state == "mismatch") "changed" else "storage"
                }
            }
        }
    }
}

@Composable
internal fun PaymentForm(order: PaymentOrder, journal: PaymentJournal, current: () -> Boolean) {
    val book = order.book
    val session = book.session
    val scope = rememberCoroutineScope()
    val context = LocalContext.current.applicationContext
    val form = remember { PaymentBuffer(FinanceDeviceStore(context, session.route, book.sessionId, order.key), scope) }
    var picker by remember { mutableStateOf("") }
    var intent by remember(order.sequence, journal.available) { mutableStateOf<PaymentIntent?>(null) }
    var problem by remember { mutableStateOf("") }
    var loading by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { form.restore(order, journal) }
    val input = form.input
    val exact = intent
    fun edit(name: String, value: Any?) {
        if (input == null || loading || !journal.available) return
        problem = ""
        intent = null
        form.change(name, value)
    }
    when {
        form.storage.isNotEmpty() -> NessieNotice(
            if (form.storage == "storage") session.draftText("states.storage") else session.payment("states.changed"))
        input == null -> NessieSpinner(label = session.payment("states.pending"))
        picker.isNotEmpty() -> {
            val name = picker
            NessiePageMargin { NessieButton(session.copy("Back"), { picker = "" }) }
            CustomerDirectory(session, rememberActions()) { row ->
                if (current() && picker == name && journal.available) {
                    edit(name, JSONObject().put("label", row.name).put("reference", JSONObject(row.link.reference)))
                    picker = ""
                }
            }
        }
        exact != null && journal.available -> NessieSection(title = session.payment("reviewTitle")) {
            PaymentFacts(book, order.action, exact.command, exact.review, current)
            NessieButton(session.copy("Back"), { intent = null })
            NessieButton(session.payment("confirm"), {
                if (current() && journal.available) {
                    intent = null
                    journal.run(JournalMode.Submit, exact, current)
                }
            }, variant = NessieButtonVariant.Primary)
        }
        else -> NessieSection(title = session.payment("actions." + order.action.action)) {
            val enabled = journal.available && !loading
            PaymentEditor(order, input, enabled, { name, value -> edit(name, value) }) { if (current() && enabled) picker = it }
            if (problem.isNotEmpty()) NessieNotice(session.payment("states.$problem"))
            if (loading) NessieSpinner(label = session.payment("states.pending"))
            NessieButton(session.payment("review"), {
                if (current() && journal.available && !loading && !form.saving) {
                    loading = true
                    problem = ""
                    scope.launch {
                        try {
                            val next = order.review(input)
                            if (current() && journal.available && input === form.input) intent = next
                        } catch (cancelled: CancellationException) { throw cancelled }
                        catch (error: Exception) {
                            problem = when (error) {
                                is DraftStateError -> error.state
                                is IllegalArgumentException, is java.time.DateTimeException -> "invalid"
                                else -> "reviewUnavailable"
                            }
                        } finally { loading = false }
                    }
                }
            }, enabled = enabled && !form.saving)
        }
    }
}

@Composable
private fun PaymentEditor(order: PaymentOrder, input: JSONObject, enabled: Boolean, edit: (String, Any?) -> Unit, choose: (String) -> Unit) {
    val session = order.book.session
    val action = order.action
    @Composable fun field(name: String, label: String = session.payment("fields.$name"), required: Boolean = true) {
        NessieFormField(label, isRequired = required) {
            NessieTextField(input.text(name), { edit(name, it) }, label, enabled = enabled)
        }
    }
    @Composable fun party(name: String, pick: String) {
        val label = input.obj(name).text("label")
        val empty = if (name == "payer") "unlinkedPayer" else "missingDebtor"
        NessieValueRow(session.payment("fields.$name"), label.ifEmpty { session.payment(empty) })
        NessieButton(session.payment(pick), { choose(name) }, enabled = enabled)
        if (name == "payer" && label.isNotEmpty()) NessieButton(session.payment("unlinkPayer"), { edit(name, null) }, enabled = enabled)
    }
    NessieNotice(session.payment(action.meaning))
    if (action == PaymentOperation.Record) {
        party("debtor", "chooseDebtor")
        field("payerDescription")
        party("payer", "choosePayer")
        val label = session.payment("fields.currency")
        NessieFormField(label, isRequired = true) {
            NessieSelect(label, input.text("currency"), { edit("currency", it) },
                recordFinanceScales.keys.sorted().map { NessieOption(it, it) }, enabled = enabled)
        }
    }
    if (action == PaymentOperation.Reverse) {
        NessieNotice(session.payment("fullReversal"))
        field("reason")
    } else {
        if (action != PaymentOperation.Record) NessieValueRow(session.payment("fields.currency"), order.currency)
        field("amount")
    }
    FinanceDayInput(session, session.payment("fields.date"), input.text("date"), { edit("date", it) }, enabled = enabled)
    if (action == PaymentOperation.Allocate) {
        NessieNotice(session.payment("unknownDispute"))
        field("disputedAmount", required = false)
    }
    if (action == PaymentOperation.Record || action == PaymentOperation.Refund) {
        NessieNotice(session.payment("statementReferenceHelp"))
        field("statement", session.payment("statementReference"))
    }
}
