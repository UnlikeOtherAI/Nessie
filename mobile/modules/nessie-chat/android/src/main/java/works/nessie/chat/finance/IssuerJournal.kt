package works.nessie.chat

import android.content.Context
import androidx.compose.runtime.*
import kotlinx.coroutines.*
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal class IssuerRead(val session: PageSession, val books: FinanceBooks, val setup: InvoiceSetup) {
    val entity = books.entities.rows.firstOrNull { it.id == books.entities.id }
    val admin = books.allows("issuer", "admin")
    val view = books.allows("issuer")
    val reference = setup.issuer?.draftAt("configuration.reference")
    val target = books.entities.id ?: "default"
    fun journal(context: Context, sessionId: String) = FinanceJournal(context, session, sessionId, books.ledger.orEmpty(),
        target, "issuer.setup", mapOf("issuer.configure" to "configuration.reference.issuerId", "series.create" to "seriesId"),
        ledgerField = "ledgerId")

    fun initial(): JSONObject {
        val ledger = books.ledger ?: UUID.randomUUID().toString()
        val ref = reference ?: JSONObject().put("organizationId", session.route.organization).put("teamId", session.route.team)
            .put("issuerId", UUID.randomUUID().toString())
        return JSONObject().put("ledgerId", ledger).put("reference", ref).put("base", setup.issuer ?: JSONObject.NULL)
            .put("form", IssuerForm.fields(setup.issuer ?: JSONObject())).put("touched", JSONArray())
    }

    fun different(state: JSONObject) = (books.ledger != null && state.text("ledgerId") != books.ledger) ||
        (reference != null && state.obj("reference").text("issuerId") != reference.text("issuerId"))

    fun conflict(state: JSONObject) = different(state) ||
        !state.draftAt("base.configuration.reference").financeSame(reference ?: JSONObject())

    fun confirmed(attempt: JSONObject): Boolean {
        val command = attempt.obj("command")
        if (attempt.isNull("receipt") || books.ledger != command.text("ledgerId")) return false
        if (attempt.text("operation") == "series.create") return setup.series.any { it.id == command.text("seriesId") }
        val expected = command.draftAt("configuration.reference")
        return reference != null && reference.text("issuerId") == expected.text("issuerId") &&
            reference.getLong("configurationVersion") >= expected.getLong("configurationVersion")
    }

    suspend fun rejection(attempt: JSONObject): JSONObject {
        val command = attempt.getJSONObject("command")
        val value = session.post(books.entities.path("$FINANCE_API/native/issuer/reconcile"), command)
        val original = value.obj("original")
        val latest = value.obj("canonical")
        require(value.text("status") == "namespace_rejected" && original.text("key") == command.text("key") &&
            original.text("ledgerId") == command.text("ledgerId") && original.text("inputHash") == attempt.text("hash") &&
            latest.text("ledgerId") == books.ledger && reference != null && latest.text("issuerId") == reference.text("issuerId") &&
            latest.getLong("configurationVersion") == reference.getLong("configurationVersion"))
        return value
    }
}

internal suspend fun PageSession.issuerRead(): IssuerRead {
    val books = financeBooks()
    require(books.context != null)
    if (!(books.allows("issuer") || (books.ledger == null && books.allows("issuer", "admin")))) throw DraftStateError("readDenied")
    val setup = if (books.ledger == null) InvoiceSetup(null, emptyList()) else invoiceSetup(books)
    val ref = setup.issuer?.draftAt("configuration.reference")
    require((ref == null || ref.getLong("configurationVersion") > 0) && setup.series.all { it.text("issuerId") == ref?.text("issuerId") })
    return IssuerRead(this, books, setup)
}

internal class IssuerJournal(
    private val journal: FinanceJournal, private val scope: CoroutineScope,
) {
    var state by mutableStateOf(JSONObject())
        private set
    var busy by mutableStateOf(false)
        private set
    var saving by mutableStateOf(false)
        private set
    var status by mutableStateOf("")
        private set
    var absent by mutableStateOf(false)
        private set
    private var durable: JSONObject? = null
    val form get() = state.obj("form")
    val attempt get() = state.obj("attempt")
    val pending get() = !state.isNull("attempt")
    val stored get() = status != "storage" && state.has("form")
    val editable get() = stored && !busy
    val ready get() = editable && !saving
    val model get() = IssuerForm(state.obj("base"), form)

    suspend fun restore(read: IssuerRead) {
        if (state.has("form") || busy) return
        busy = true
        try {
            val saved = journal.read()
            durable = saved
            if (saved == null) {
                state = read.initial()
                return
            }
            val reference = saved.getJSONObject("reference")
            require(reference.text("teamId") == read.session.route.team && reference.text("organizationId") == read.session.route.organization &&
                financeId(reference.text("issuerId")) && saved.optJSONObject("form") != null)
            state = saved
            when {
                read.confirmed(attempt) -> retire(read, true)
                !attempt.isNull("receipt") -> status = "accepted"
                pending -> status = attempt.text("refusal")
                read.conflict(state) && state.getJSONArray("touched").length() == 0 -> retire(read, false)
            }
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { status = "storage" }
        finally { busy = false }
    }

    private fun touched(): Set<String> {
        val keys = state.getJSONArray("touched")
        return List(keys.length()) { keys.getString(it) }.toSet()
    }

    fun change(read: IssuerRead, fields: Map<String, Any>, series: Boolean = false) {
        if (!read.admin || !editable || !read.session.active()) return
        var next = state
        for ((key, value) in fields) next = next.draftSet((if (series) "series." else "form.") + key, value)
        state = if (series) next else next.draftSet("touched", JSONArray((touched() + fields.keys).sorted()))
        if (!pending) status = "local"
        persist(read)
    }

    fun persist(read: IssuerRead) {
        if (saving || !state.has("form")) return
        saving = true
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            withContext(NonCancellable) {
                try {
                    do {
                        val value = state
                        durable = journal.save(value, durable)
                        if (state === value) break
                    } while (read.session.active())
                    if (status == "storage") status = "local"
                } catch (_: Exception) { status = "storage" }
                finally { saving = false }
            }
        }
    }

    fun canRebase(read: IssuerRead): Boolean {
        if (!ready || !read.view || !read.admin || !attempt.isNull("receipt")) return false
        if (!pending) return read.conflict(state)
        if (read.different(state)) return attempt.text("operation") == "issuer.configure" && read.reference != null
        return absent && attempt.text("refusal") in listOf("conflict", "invalid")
    }

    fun rebase(read: IssuerRead, current: () -> Boolean) {
        if (!current() || !canRebase(read)) return
        busy = true
        scope.launch {
            try {
                val proof = if (pending && read.different(state)) read.rejection(attempt) else null
                if (current()) retire(read, false, proof)
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { status = "unavailable" }
            finally { busy = false }
        }
    }

    private suspend fun retire(read: IssuerRead, recorded: Boolean, rejection: JSONObject? = null) {
        val updated = read.initial()
        val history = state.rows("history").toMutableList()
        if (pending) history.add(attempt.draftSet("rejection", rejection))
        val config = attempt.text("operation") == "issuer.configure"
        val snapshot = attempt.obj("review")
        val keys = touched().filter { key ->
            !recorded || !config || form.opt(key)?.toString() != snapshot.obj("form").opt(key)?.toString()
        }
        for (key in keys) updated.getJSONObject("form").put(key, form.get(key))
        if (!recorded || config || !state.obj("series").financeSame(snapshot.obj("series"))) {
            updated.put("series", state.opt("series"))
        }
        updated.put("touched", JSONArray(keys)).put("history", JSONArray(history.takeLast(100)))
        state = journal.save(updated, durable)
        durable = state
        absent = false
        status = if (recorded) "saved" else "review"
    }

    fun run(read: IssuerRead, mode: JournalMode, series: Boolean, current: () -> Boolean, refresh: () -> Unit) {
        if (!current() || !ready || !(if (mode == JournalMode.Check) read.view else read.admin)) return
        if (mode == JournalMode.Submit && (pending || read.conflict(state))) return
        busy = true
        status = "working"
        scope.launch {
            try {
                if (mode == JournalMode.Submit) stage(series)
                val configure = attempt.text("operation") == "issuer.configure"
                val endpoint = read.books.entities.path(if (configure) "issuer" else "series")
                if (!current() || (read.different(state) && mode != JournalMode.Check)) {
                    status = "conflict"
                    return@launch
                }
                state = journal.finish(requireNotNull(durable), endpoint, if (configure) "PUT" else "POST", mode, current)
                durable = state
                status = "accepted"
                if (current()) refresh()
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (error: Exception) { failed(error, read) }
            finally { busy = false }
        }
    }

    private suspend fun stage(series: Boolean) {
        val key = UUID.randomUUID().toString()
        val command = if (series) IssuerForm.series(state, key) else model.command(state, key)
        val snapshot = JSONObject().put("form", form).put("series", state.opt("series"))
        try {
            durable = journal.save(state, durable)
            state = journal.stage(command, snapshot, durable, if (series) "series.create" else "issuer.configure")
            durable = state
            absent = false
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { throw DraftStateError("storage") }
    }

    private fun failed(error: Exception, read: IssuerRead) {
        if (error is DraftStateError) {
            if (error.state == "retryReady") {
                absent = true
                status = attempt.text("refusal").ifEmpty { "retry" }
            } else status = if (error.state == "storage") "storage" else "unavailable"
            return
        }
        val code = (error as? PageFailure)?.detail?.text("code")
        status = when {
            error !is PageFailure -> if (pending) "unavailable" else "invalid"
            code == "FINANCE_NATIVE_OPERATION_COLLISION" -> "collision"
            error.code in listOf("HTTP_401", "HTTP_403") -> "denied"
            code in listOf("FINANCE_NATIVE_STALE_ISSUER", "FINANCE_NATIVE_SERIES_CONFLICT",
                "FINANCE_NATIVE_SETUP_NAMESPACE_CONFLICT", "FINANCE_NATIVE_ISSUER_MISMATCH") -> "conflict"
            error.code in listOf("HTTP_400", "HTTP_422") -> "invalid"
            else -> "unavailable"
        }
        if (pending && status in listOf("invalid", "conflict")) {
            state = state.draftSet("attempt.refusal", status)
            persist(read)
        }
    }
}
