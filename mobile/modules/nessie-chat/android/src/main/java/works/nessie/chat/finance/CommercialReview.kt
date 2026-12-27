package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import java.util.UUID

internal fun PageSession.commercial(key: String, vararg args: Pair<String, Any?>) = finance("financeNativeActions.$key", *args)

/** Says what to change when dates, a rule set or an e-invoicing mandate stopped a preparation. */
private fun PageSession.commercialRemedy(refusal: JSONObject): String? {
    val key = when (refusal.text("reason")) {
        "later_rules" -> "laterRulesRemedy"
        "outside_rules" -> "dateRemedy"
        "credit_rules_ended" -> "creditRulesEnded"
        "credit_rules_differ" -> "creditRulesDiffer"
        "e_invoicing_required" -> "eInvoicingRemedy"
        else -> return null
    }
    return commercial(key, "from" to financeDay(refusal.text("effectiveFrom"), copy.locale),
        "through" to financeDay(refusal.text("effectiveThrough"), copy.locale))
}

private class CommercialEditing(
    val journal: FinanceJournal, val scope: CoroutineScope, val current: () -> Boolean,
) {
    var showing by mutableStateOf(false)
    var facts by mutableStateOf<CommercialFacts?>(null)
    var stored by mutableStateOf<JSONObject?>(null)
    var input by mutableStateOf(JSONObject())
    var command by mutableStateOf<JSONObject?>(null)
    var reviewed by mutableStateOf<JSONObject?>(null)
    var state by mutableStateOf("")
    var refusal by mutableStateOf<JSONObject?>(null)
    var busy by mutableStateOf(false)
    var step by mutableIntStateOf(0)
    private var writer: Job? = null
    val attempt get() = stored?.optJSONObject("attempt")
    val result get() = attempt?.optJSONObject("receipt")?.text("resultId").orEmpty()
    val history get() = stored?.rows("history").orEmpty()

    private fun runAction(fallback: String, action: suspend () -> Unit) {
        if (busy || !current()) return
        busy = true
        state = ""
        scope.launch {
            try {
                writer?.join()
                if (current()) action()
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (error: Exception) { state = (error as? DraftStateError)?.state ?: fallback }
            finally { busy = false }
        }
    }

    fun open(source: CommercialSource) = runAction("sourceUnavailable") {
        showing = true
        step = 0
        facts = null
        reviewed = null
        stored = journal.read()
        input = stored?.optJSONObject("input") ?: JSONObject()
        if (attempt == null && current()) facts = source.load()
    }

    fun change(value: JSONObject) {
        if (!current() || busy || reviewed != null || attempt != null) return
        input = value
        state = ""
        val previous = writer
        writer = scope.launch {
            previous?.join()
            if (attempt == null && input === value && current()) {
                try {
                    stored = journal.save((stored ?: JSONObject()).draftSet("input", value), stored)
                } catch (cancelled: CancellationException) { throw cancelled }
                catch (error: Exception) { state = (error as? DraftStateError)?.state ?: "storage" }
            }
        }
    }

    private fun saved() = input.financeSame(stored?.optJSONObject("input") ?: JSONObject())

    fun close() = runAction("storage") {
        if (saved()) showing = false else state = "storage"
    }

    fun check(source: CommercialSource, loaded: CommercialFacts) = runAction("failed") {
        if (!saved()) throw DraftStateError("storage")
        val request = loaded.command(input, UUID.randomUUID().toString()) ?: throw DraftStateError("invalid")
        val review = source.review(request, loaded)
        if (current()) {
            command = request
            reviewed = review
        }
    }

    fun perform(source: CommercialSource, mode: JournalMode) = runAction("pending") {
        if (!source.books.allows(source.kind, "create")) throw DraftStateError("unavailable")
        if (mode == JournalMode.Submit) {
            val request = requireNotNull(command)
            if (!source.credit && request.getLong("expectedDraftRevision") != source.record.getLong("revision"))
                throw DraftStateError("sourceRemedy")
            stored = journal.stage(request, requireNotNull(reviewed), stored)
        }
        val pending = requireNotNull(stored)
        try {
            stored = journal.finish(pending, source.endpoint, mode = mode, current = current)
        } catch (error: PageFailure) {
            if (mode == JournalMode.Check || !error.code.startsWith("HTTP_4") ||
                error.code in setOf("HTTP_408", "HTTP_429") || error.detail?.text("code") !in preparationRefusals) throw error
            stored = journal.save(pending.draftSet("attempt", null), pending)
            reviewed = null
            facts = null
            refusal = error.details
            state = "refused"
        }
    }

    fun another(source: CommercialSource) = runAction("storage") {
        if (!source.credit || result.isEmpty() || history.size >= 100) return@runAction
        val value = JSONObject().put("history", JSONArray(history + requireNotNull(attempt)))
        stored = journal.save(value, stored)
        input = JSONObject()
        step = 0
        reviewed = null
        facts = null
        if (current()) facts = source.load()
    }
}

@Composable
internal fun CommercialReview(source: CommercialSource, current: () -> Boolean) {
    val session = source.session
    val latest by rememberUpdatedState(current)
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val editing = remember(source.ledger, source.record.id, source.kind) {
        CommercialEditing(source.journal(context), scope) { latest() }
    }
    fun text(key: String) = session.commercial(key)
    with(editing) {
        if (!showing) {
            NessiePageMargin {
                NessieButton(text(if (source.credit) "reviewCredit" else "reviewInvoice"), { open(source) }, enabled = !busy)
            }
            return
        }
        if (busy) NessieSpinner(label = text("preparation.working"))
        if (state.isNotEmpty()) NessiePageMargin { NessieNotice(text(state), tone = NessieTone.Warning) }
        val remedy = refusal?.takeIf { state == "refused" }?.let(session::commercialRemedy)
        if (remedy != null) NessiePageMargin { NessieNotice(remedy) }
        val loaded = facts
        val review = reviewed
        when {
            attempt != null -> CommercialOutcome(source, editing)
            loaded != null && review != null -> {
                CommercialSummary(session, loaded, input.obj("fields"), requireNotNull(command), review)
                NessieSection {
                    NessieNotice(text("preparation.reviewed"))
                    NessieButton(text("preparation.prepare"), { perform(source, JournalMode.Submit) },
                        variant = NessieButtonVariant.Primary, enabled = !busy)
                    NessieButton(text("editFacts"), { reviewed = null; state = "" }, enabled = !busy)
                }
            }
            loaded != null -> CommercialForm(session, loaded, step, { step = it }, input, ::change, !busy) {
                check(source, loaded)
            }
            !busy -> NessieSection {
                NessieButton(text("reload"), { open(source) })
                NessieButton(text("reviewIssuer"), {
                    if (latest()) session.open(source.books.entities.path("/admin/finance?section=issuer"))
                })
            }
        }
        NessiePageMargin { NessieButton(text("close"), ::close, enabled = !busy) }
    }
}

@Composable
private fun CommercialOutcome(source: CommercialSource, editing: CommercialEditing) {
    val session = source.session
    fun text(key: String) = session.commercial(key)
    with(editing) {
        NessieSection {
            if (result.isEmpty()) {
                NessieNotice(text("pendingExplanation"))
                NessieButton(text("checkOutcome"), { perform(source, JournalMode.Check) }, enabled = !busy)
                if (state == "retryReady") NessieButton(text("preparation.retry"), {
                    perform(source, JournalMode.Retry)
                }, enabled = !busy)
            } else {
                NessieNotice(text("preparation.numbered"), tone = NessieTone.Success)
                NessieButton(text("preparation.resume"), {
                    if (current()) session.open(source.books.entities.path(source.inventory + "/" + result))
                }, enabled = !busy)
                if (source.credit && history.size < 100) {
                    NessieButton(text("newCreditReview"), { another(source) }, enabled = !busy)
                }
            }
        }
    }
}
