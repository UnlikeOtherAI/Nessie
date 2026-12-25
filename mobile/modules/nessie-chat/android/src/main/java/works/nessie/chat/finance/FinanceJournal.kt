package works.nessie.chat

import android.content.Context
import org.json.JSONObject

internal enum class JournalMode { Submit, Check, Retry }

internal val preparationRefusals = setOf(
    "FINANCE_NATIVE_INVALID_REQUEST", "FINANCE_NATIVE_STALE_ISSUER",
    "FINANCE_NATIVE_STALE_DRAFT", "FINANCE_NATIVE_STALE_CORRECTION",
    "FINANCE_NATIVE_ISSUER_MISMATCH", "FINANCE_NATIVE_SERIES_CONFLICT",
    "FINANCE_NATIVE_UNSUPPORTED_NUMBERING", "FINANCE_NATIVE_INCOMPLETE_ISSUER_PROFILE",
    "FINANCE_NATIVE_RULES_REFUSED", "FINANCE_NATIVE_ISSUE_SOURCE_CHANGED",
    "FINANCE_NATIVE_ISSUE_DRAFT_ALREADY_ISSUED"
)

internal class FinanceJournal(
    context: Context, private val session: PageSession, sessionId: String, private val ledger: String,
    private val target: String, private val action: String, private val sharedActions: Map<String, String> = emptyMap(),
    private val ledgerField: String? = null,
) {
    // Before the first issuer save, discovery has no ledger. Scope that journal by business.
    private val namespace = if (ledgerField == null) ledger else "setup"
    private fun ledgerId(state: JSONObject?) = if (ledgerField == null) ledger else state?.text(ledgerField).orEmpty()
    private val store = FinanceDeviceStore(context, session.route, sessionId, "operation/$namespace/$action/$target",
        PersonShelf.FinanceOperations, expires = false)

    private fun operation(attempt: JSONObject): String {
        if (sharedActions.isEmpty()) return action
        val name = attempt.text("operation")
        val field = sharedActions[name] ?: throw DraftStateError("mismatch")
        val command = attempt.obj("command")
        val id = if ('.' in field) command.draftAt(field.substringBeforeLast('.')).text(field.substringAfterLast('.')) else command.text(field)
        if (!financeId(id) || (!attempt.isNull("receipt") && attempt.obj("receipt").text("resultId") != id)) {
            throw DraftStateError("mismatch")
        }
        return name
    }

    suspend fun read(): JSONObject? {
        require(session.active())
        val bytes = store.read() ?: return null
        val value = JSONObject(String(bytes, Charsets.UTF_8))
        val ledger = ledgerId(value)
        if (!financeId(ledger) || value.text("target") != target || value.text("ledger") != ledger ||
            value.text("action") != action) throw DraftStateError("corrupt")
        value.optJSONObject("attempt")?.let { attempt ->
            val action = operation(attempt)
            val command = attempt.getJSONObject("command")
            val receipt = attempt.optJSONObject("receipt")
            if (!financeId(command.text("key")) || command.text("ledgerId") != ledger ||
                command.optInt("contractVersion") != 1 || FinanceCommitment.hash(action, command) != attempt.text("hash") ||
                (receipt != null && !FinanceCommitment.matches(receipt, action, command))) throw DraftStateError("mismatch")
        }
        return value
    }

    suspend fun save(value: JSONObject, replacing: JSONObject?): JSONObject {
        require(session.active())
        val data = value.draftSet("ledger", ledgerId(value)).draftSet("target", target).draftSet("action", action)
        store.write(data.toString().toByteArray(), compare = true, expected = replacing?.toString()?.toByteArray())
        return data
    }

    suspend fun stage(command: JSONObject, review: JSONObject, previous: JSONObject?, name: String? = null): JSONObject {
        if (previous?.optJSONObject("attempt") != null || command.text("ledgerId") != ledgerId(previous) ||
            !financeId(command.text("key"))) throw DraftStateError("mismatch")
        val attempt = JSONObject().put("command", command).put("review", review).put("operation", name)
        attempt.put("hash", FinanceCommitment.hash(operation(attempt), command))
        return save((previous ?: JSONObject()).draftSet("attempt", attempt), previous)
    }

    suspend fun finish(
        pending: JSONObject, endpoint: String, method: String = "POST", mode: JournalMode, current: () -> Boolean,
    ): JSONObject {
        val stored = read()
        val original = pending.getJSONObject("attempt")
        val action = operation(original)
        val command = original.getJSONObject("command")
        if (!current() || FinanceCommitment.canonical(pending) != FinanceCommitment.canonical(stored)) throw DraftStateError("mismatch")
        val recovered = if (mode == JournalMode.Submit) null else {
            val query = mapOf("ledgerId" to command.text("ledgerId"), "action" to action)
            val path = clientsQuery("$FINANCE_API/native/operations/" + command.text("key"), query)
            val result = session.get(path)
            if (!current() || result.text("customerAvailability") != "not_asserted" || !result.has("receipt"))
                throw DraftStateError("pending")
            result.optJSONObject("receipt")
        }
        val receipt = recovered ?: run {
            if (!original.isNull("receipt")) throw DraftStateError("mismatch")
            if (mode == JournalMode.Check) throw DraftStateError("retryReady")
            if (FinanceCommitment.canonical(pending) != FinanceCommitment.canonical(read()) || !current()) throw DraftStateError("mismatch")
            val reply = session.exchange("$FINANCE_API/native/$endpoint", method, command)
            reply.getJSONObject("data").getJSONObject("receipt")
        }
        if (!current() || !FinanceCommitment.matches(receipt, action, command)) throw DraftStateError("mismatch")
        val updated = pending.draftSet("attempt.receipt", receipt)
        operation(updated.obj("attempt"))
        return save(updated, pending)
    }
}
