package works.nessie.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import works.nessie.ui.NessieTone

/** One read of the server, kept until it is read again. */
internal class AutoQuery {
    var data by mutableStateOf<AutoValue?>(null)
        private set
    var failure by mutableStateOf<Throwable?>(null)
        private set
    var fetching by mutableStateOf(false)
        private set
    private var path by mutableStateOf("")
    private var whole = false
    private var serial = 0

    val pending: Boolean get() = data == null && failure == null

    /** Reads [path]. Another address starts empty; the same one keeps what it shows until the answer is in. */
    suspend fun load(session: AdminSession, path: String?, envelope: Boolean = false) {
        if (path.isNullOrEmpty()) return clear()
        if (path != this.path) clear()
        this.path = path
        whole = envelope
        val turn = ++serial
        fetching = true
        try {
            val answer = if (envelope) session.autoWhole(path) else session.autoRead(path)
            if (turn == serial) {
                data = answer
                failure = null
            }
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            if (turn == serial) failure = error
        } finally {
            if (turn == serial) fetching = false
        }
    }

    /** What this address answered. While another one is being read, the old answer is not its. */
    fun value(path: String?): AutoValue? = data.takeIf { path == this.path }

    fun rows(path: String?): List<AutoValue> = value(path)?.items.orEmpty()

    suspend fun reload(session: AdminSession) = load(session, path, whole)

    fun clear() {
        serial++
        path = ""
        data = null
        failure = null
        fetching = false
    }

    /** A write that answers with the record itself. */
    fun replace(value: AutoValue) {
        serial++
        data = value
        failure = null
        fetching = false
    }
}

/** The lines for a read that is not in: a spinner, or what went wrong with a way to try again. */
internal fun AutoLines.pending(query: AutoQuery, message: String? = null, prefix: String = ""): Boolean {
    if (query.failure != null) {
        notice(prefix + "error", message ?: adminText("common.forms.actionFailed"), NessieTone.Danger)
        button(prefix + "retry", adminText("common.retry")) { autoLaunch { query.reload(session) } }
        return true
    }
    if (query.data == null) loading(prefix + "loading")
    return query.data == null
}

/** One page of a list at a time, walked by the server's cursors. */
internal class AutoPages {
    private var cursor by mutableStateOf("")
    private var backward by mutableStateOf(false)
    private var index by mutableIntStateOf(0)
    private var limit by mutableIntStateOf(25)
    val query = AutoQuery()

    val rows: List<AutoValue> get() = query.data?.get("data")?.items.orEmpty()
    private val meta: AutoValue get() = query.data?.get("meta") ?: AutoValue.NULL
    val total: Int? get() = meta["total"].number?.toInt()

    fun path(base: String, vararg params: Pair<String, String>): String {
        val pairs = params.filter { it.second.isNotEmpty() }.toMutableList()
        pairs += "direction" to if (backward) "backward" else "forward"
        pairs += "limit" to limit.toString()
        if (cursor.isNotEmpty()) pairs += "cursor" to cursor
        return base + "?" + pairs.joinToString("&") { (name, value) -> name + "=" + Auto.query(value) }
    }

    suspend fun load(session: AdminSession, path: String?) = query.load(session, path, envelope = true)

    /** Another filter: its first page. A cursor names a row of the list before it. */
    fun reset() {
        cursor = ""
        backward = false
        index = 0
    }

    fun pager(lines: AutoLines, id: String) {
        if (query.data == null) return
        val known = total
        val size = limit
        val shown = index + 1
        val count = if (known != null) maxOf(1, (known + size - 1) / size) else {
            if (meta["hasMore"].yes) shown + 1 else shown
        }
        lines.custom(id) {
            AdminPager(lines.session, shown, count, known, size, onPage = { turn(it - 1) }, onPageSize = {
                limit = it
                reset()
            })
        }
    }

    private fun turn(next: Int) {
        if (next > index) {
            val target = meta["nextCursor"].text
            if (target.isEmpty()) return
            cursor = target
            backward = false
            index += 1
        } else {
            val target = meta["prevCursor"].text
            if (target.isEmpty() || next <= 0) return reset()
            cursor = target
            backward = true
            index = next
        }
    }
}

internal fun AutoLines.pending(pages: AutoPages, message: String? = null, prefix: String = ""): Boolean =
    pending(pages.query, message, prefix)

internal fun AutoLines.pager(pages: AutoPages, id: String = "pager") = pages.pager(this, id)

/** A write a person started: one at a time, with what it is and how it failed. */
internal class AutoWork {
    var running by mutableStateOf<String?>(null)
        private set
    var error by mutableStateOf<String?>(null)

    val busy: Boolean get() = running != null

    fun run(id: String, session: AdminSession, fallback: String? = null, work: suspend () -> Unit) {
        if (running != null) return
        running = id
        error = null
        autoLaunch {
            try {
                work()
            } catch (stopped: CancellationException) {
                throw stopped
            } catch (failed: Exception) {
                error = session.autoError(failed, fallback)
            } finally {
                running = null
            }
        }
    }
}

/**
 * Saves a record as it changes: at once for a choice, when typing rests for a text, and what is held on the way out.
 * Every save carries the whole edited part, so a later one replaces an earlier one still waiting. A write gets a
 * session that outlives the page, because a person may leave before typing rests.
 */
internal class AutoSaver(private val session: AdminSession) {
    enum class State { Idle, Saving, Saved, Failed }

    var state by mutableStateOf(State.Idle)
        private set
    var failure by mutableStateOf<Throwable?>(null)
        private set
    private var held: (suspend (AdminSession) -> Unit)? = null
    private var last: (suspend (AdminSession) -> Unit)? = null
    private var timer: Job? = null
    private var writing = false
    private var kept: KeptPage? = null

    fun save(typed: Boolean = false, wait: Long = 800, write: suspend (AdminSession) -> Unit) {
        held = write
        if (kept == null) kept = session.page.keep()
        timer?.cancel()
        if (!typed) return flush()
        timer = autoLaunch {
            delay(wait)
            timer = null
            flush()
        }
    }

    fun flush() {
        timer?.cancel()
        timer = null
        val write = held
        if (writing || write == null) return
        held = null
        last = write
        writing = true
        state = State.Saving
        val through = kept?.let { AdminSession(it.session, session.route, session.viewer) } ?: session
        autoLaunch {
            try {
                write(through)
                failure = null
                last = null
                state = State.Saved
            } catch (stopped: CancellationException) {
                state = State.Idle
                throw stopped
            } catch (failed: Exception) {
                failure = failed
                state = State.Failed
            } finally {
                writing = false
                rest()
            }
            if (timer == null) flush()
        }
    }

    fun retry() {
        if (held == null) held = last
        if (kept == null) kept = session.page.keep()
        flush()
    }

    /** Nothing more to say about an earlier failure: the form changed and does not hold yet. */
    fun forget() {
        timer?.cancel()
        timer = null
        held = null
        rest()
    }

    private fun rest() {
        if (writing || held != null) return
        kept?.release?.invoke()
        kept = null
    }
}

/** "Saving…", "Saved", or what failed with a way to try again. */
internal fun AutoLines.status(saver: AutoSaver, message: String? = null) {
    when (saver.state) {
        AutoSaver.State.Idle -> Unit
        AutoSaver.State.Saving -> notice("autosave", adminText("common.autosave.saving"))
        AutoSaver.State.Saved -> notice("autosave", adminText("common.autosave.saved"), NessieTone.Success)
        AutoSaver.State.Failed -> {
            val failed = adminText("common.autosave.failed")
            val reason = message ?: saver.failure?.let { session.autoError(it, failed) } ?: failed
            notice("autosave", reason, NessieTone.Danger)
            button("autosave-retry", adminText("common.autosave.retry")) { saver.retry() }
        }
    }
}
