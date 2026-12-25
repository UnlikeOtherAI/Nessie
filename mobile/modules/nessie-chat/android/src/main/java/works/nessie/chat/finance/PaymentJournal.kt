package works.nessie.chat

import android.content.Context
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

internal enum class PaymentOperation(val action: String, val result: String, val endpoint: String, val meaning: String) {
    Record("settlement.record", "settlementId", "settlements", "recordMeaning"),
    Allocate("allocation.create", "allocationId", "allocations", "allocationMeaning"),
    Reverse("allocation.reverse", "reversalId", "allocations/reverse", "reversalMeaning"),
    Refund("refund.record", "refundId", "refunds", "refundMeaning");

    companion object {
        fun refusal(error: Exception): String? {
            if (error !is PageFailure || error.code !in setOf("HTTP_404", "HTTP_409")) return null
            return when (error.detail?.text("code")) {
                "FINANCE_NATIVE_ALLOCATION_CAPACITY_EXCEEDED" -> "capacity"
                "FINANCE_NATIVE_ALLOCATION_STALE_SEQUENCE", "FINANCE_NATIVE_ALLOCATION_ALREADY_REVERSED",
                "FINANCE_NATIVE_ALLOCATION_SOURCE_KEY_CONFLICT", "FINANCE_NATIVE_ALLOCATION_RESULT_ID_CONFLICT",
                "FINANCE_NATIVE_SETTLEMENT_SOURCE_COLLISION", "FINANCE_NATIVE_SETTLEMENT_SETTLEMENT_COLLISION",
                "FINANCE_NATIVE_STALE_ISSUER" -> "conflict"
                "FINANCE_NATIVE_ALLOCATION_INVALID_EFFECTIVE_DATE", "FINANCE_NATIVE_SETTLEMENT_CURRENCY_UNSUPPORTED",
                "FINANCE_NATIVE_SETTLEMENT_RECEIVED_DATE_INVALID" -> "invalid"
                "FINANCE_NATIVE_ALLOCATION_INVALID_HISTORY", "FINANCE_NATIVE_ALLOCATION_HISTORY_UNAVAILABLE" -> "historical"
                "FINANCE_NATIVE_ALLOCATION_SOURCE_NOT_FOUND", "FINANCE_NATIVE_ALLOCATION_INCOMPATIBLE_SCOPE",
                "FINANCE_NATIVE_ALLOCATION_EVIDENCE_UNAVAILABLE", "FINANCE_NATIVE_SETTLEMENT_SOURCE_CHANGED",
                "FINANCE_NATIVE_SETTLEMENT_SOURCE_UNAVAILABLE", "FINANCE_NATIVE_SETTLEMENT_SOURCE_RETENTION_UNAVAILABLE" -> "source"
                else -> null
            }
        }
    }
}

internal class PaymentIntent(val action: PaymentOperation, val command: JSONObject, val review: JSONObject)

internal class PaymentJournal(context: Context, val book: SettlementBook, private val scope: CoroutineScope) {
    private val results = PaymentOperation.entries.associate { it.action to it.result }
    private val store = FinanceJournal(context, book.session, book.sessionId, book.ledger, "ledger", "payments", results)
    var ready by mutableStateOf(false)
        private set
    var busy by mutableStateOf(false)
        private set
    var revision by mutableIntStateOf(0)
        private set
    var problem by mutableStateOf("")
        private set
    private var state: JSONObject? by mutableStateOf(null)
    private var absentKey by mutableStateOf("")
    val entry get() = state?.optJSONObject("attempt")
    val available get() = ready && !busy && entry == null
    val canRetry get() = absentKey.isNotEmpty() && absentKey == entry?.obj("command")?.text("key")

    /** The receipt the latest attempt just recorded, which the web offers to open. */
    val recorded: String? get() {
        val item = state?.rows("history")?.lastOrNull() ?: return null
        if (item.text("status") != "committed" || item.text("operation") != PaymentOperation.Record.action) return null
        return item.obj("receipt").text("resultId").ifEmpty { null }
    }

    fun committed(draft: String) = state?.rows("history")?.any {
        it.text("status") == "committed" && it.obj("review").text("draft") == draft
    } == true

    suspend fun restore() {
        if (busy) return
        ready = false
        try {
            require(book.sessionId.isNotEmpty())
            val saved = store.read()
            val history = saved?.rows("history").orEmpty()
            require(history.size <= 1000 && history.all { it.obj("command").text("ledgerId") == book.ledger && it.text("operation") in results })
            state = saved
            absentKey = ""
            problem = ""
            if (entry?.optJSONObject("receipt") != null) archive(true)
            ready = true
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { problem = "storage" }
    }

    fun run(mode: JournalMode, intent: PaymentIntent? = null, current: () -> Boolean) {
        val action = intent?.action ?: PaymentOperation.entries.firstOrNull { it.action == entry?.text("operation") } ?: return
        if (!ready || busy || !current() || (mode != JournalMode.Check && !book.allows(action.action)) ||
            (mode == JournalMode.Retry && !canRetry)) return
        if (mode == JournalMode.Submit) {
            if (intent == null || entry != null) return
        } else if (intent != null || entry == null) return
        busy = true
        absentKey = ""
        problem = ""
        scope.launch {
            try {
                if (FinanceCommitment.canonical(store.read()) != FinanceCommitment.canonical(state)) throw DraftStateError("mismatch")
                if (intent != null) {
                    if (state?.rows("history").orEmpty().size >= 1000) throw DraftStateError("storage")
                    state = store.stage(intent.command, intent.review, state, action.action)
                }
                state = store.finish(requireNotNull(state), action.endpoint, mode = mode, current = current)
                archive(true)
                revision++
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                failed(error, mode)
            } finally { busy = false }
        }
    }

    private suspend fun archive(committed: Boolean) {
        val before = requireNotNull(state)
        val item = requireNotNull(entry).draftSet("status", if (committed) "committed" else "refused")
        val saved = before.draftSet("history", JSONArray(before.rows("history") + item)).draftSet("attempt", null)
        state = store.save(saved, before)
        problem = if (committed) "committed" else ""
    }

    private suspend fun failed(error: Exception, mode: JournalMode) {
        val reason = PaymentOperation.refusal(error)
        val failure = (error as? DraftStateError)?.state
        when {
            failure == "retryReady" -> {
                absentKey = entry?.obj("command")?.text("key").orEmpty()
                problem = "absent"
            }
            mode != JournalMode.Check && reason != null -> {
                try {
                    archive(false)
                    problem = reason
                } catch (cancelled: CancellationException) { throw cancelled }
                catch (_: Exception) { ready = false; problem = "storage" }
            }
            failure == "mismatch" || failure == "storage" || entry == null -> {
                ready = false
                problem = if (failure == "mismatch") "changed" else "storage"
            }
            else -> problem = "unknown"
        }
    }
}

@Composable
internal fun PaymentDesk(book: SettlementBook, current: () -> Boolean, content: @Composable (PaymentJournal) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val session = book.session
    val journal = remember { PaymentJournal(context.applicationContext, book, scope) }
    var version by remember { mutableIntStateOf(0) }
    LaunchedEffect(version) { journal.restore() }
    if (journal.busy) NessieSpinner(label = session.payment("states.pending"))
    if (journal.problem.isNotEmpty()) NessiePageMargin {
        val key = if (journal.problem == "committed") "committed" else "states." + journal.problem
        NessieNotice(if (journal.problem == "storage") session.draftText("states.storage") else session.payment(key))
        val recorded = if (journal.problem == "committed") journal.recorded else null
        if (recorded != null) NessieButton(session.payment("open"), {
            if (current()) session.open(book.books.entities.path("$SETTLEMENT_ROOT/$recorded"))
        })
        if (!journal.ready) NessieButton(session.payment("checkAgain"), { version++ })
    }
    val attempt = journal.entry
    val action = PaymentOperation.entries.firstOrNull { it.action == attempt?.text("operation") }
    if (attempt != null && action != null) NessieSection(title = session.payment("pendingAttempt")) {
        NessieValueRow(session.payment("originalAttempt"), session.payment("actions." + action.action))
        PaymentFacts(book, action, attempt.obj("command"), attempt.obj("review"), current)
        NessieButton(session.payment("recover"), { journal.run(JournalMode.Check, current = current) },
            enabled = journal.ready && !journal.busy)
        if (journal.canRetry && book.allows(action.action)) {
            NessieButton(session.payment("retryExact"), { journal.run(JournalMode.Retry, current = current) },
                enabled = journal.ready && !journal.busy)
        }
    }
    key(journal.revision) { content(journal) }
}
