package works.nessie.chat

import android.os.SystemClock
import android.util.Log
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay

// What a change by someone else shows: the changed rows light once, and while an agent's writes are
// arriving a line names it (`live-changes.ts` on the web).

/** The history entries this device's row writes appended: their echo lights and names nothing. */
internal object TablesOwnWrites {
    private val seqs = mutableSetOf<Long>()

    @Synchronized fun note(seq: Long?) {
        if (seq != null) seqs.add(seq)
    }

    @Synchronized fun contains(seq: Long): Boolean = seq in seqs
}

/** How long after a change arrives a read still counts as that change. */
private const val FLASH_WINDOW_MS = 10_000L
private const val FLASH_MS = 1_200L
private const val AGENT_LINE_MS = 20_000L

internal class TableLiveWatch(private val session: PageSession, private val tableId: String) {
    /** The agent whose writes are arriving, from the latest history entry. */
    var agent by mutableStateOf<String?>(null)
        private set
    /** The cells that just changed: the keys of their columns, by row. */
    var cells by mutableStateOf<Map<String, Set<String>>>(emptyMap())
        private set
    /** The rows with a cell that just changed. */
    val lit: Set<String> get() = cells.keys
    /** When someone else's change to this table was last heard. */
    var heardAt by mutableLongStateOf(0L)
        private set
    private var seen: Long? = null
    private var shown: List<TableRow> = emptyList()

    private suspend fun latest(): TableHistoryEntry? = try {
        session.readAfresh()
        session.tableHistory(tableId, null).entries.firstOrNull()
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        Log.w("NessieTables", "Who is writing was not read", error)
        null
    }

    suspend fun start() {
        seen = latest()?.seq
    }

    /** The team's tables changed. The event names none, so the history says whether this one did. */
    suspend fun heard() {
        val entry = latest() ?: return
        val before = seen
        seen = entry.seq
        if (before == null || entry.seq <= before || TablesOwnWrites.contains(entry.seq)) return
        heardAt = SystemClock.elapsedRealtime()
        agent = entry.actor.name?.trim()?.ifEmpty { null }?.takeIf { entry.actor.kind == "agent" }
    }

    /** The rows were read again: those on screen both times whose values moved on light up. */
    fun changed(rows: List<TableRow>) {
        val previous = shown.associateBy { it.id }
        shown = rows
        if (heardAt == 0L || SystemClock.elapsedRealtime() - heardAt > FLASH_WINDOW_MS) return
        val moved = LinkedHashMap<String, Set<String>>()
        for (row in rows) {
            val was = previous[row.id]?.takeIf { it.version != row.version } ?: continue
            val keys = (row.values.keys + was.values.keys).filter {
                (row.values[it] ?: TableCell.Empty) != (was.values[it] ?: TableCell.Empty)
            }
            if (keys.isNotEmpty()) moved[row.id] = keys.toSet()
        }
        if (moved.isNotEmpty()) cells = moved
    }

    suspend fun fade() {
        if (cells.isEmpty()) return
        delay(FLASH_MS)
        cells = emptyMap()
    }

    suspend fun forgetAgent() {
        delay(AGENT_LINE_MS)
        agent = null
    }
}

/** The watch of one open table, hearing the socket and following the rows on screen. */
@Composable
internal fun rememberTableLiveWatch(
    session: PageSession, tableId: String, rows: List<TableRow>, reload: () -> Unit,
): TableLiveWatch {
    val watch = remember(tableId) { TableLiveWatch(session, tableId) }
    LaunchedEffect(watch) { watch.start() }
    LaunchedEffect(watch, rows) { watch.changed(rows) }
    LaunchedEffect(watch, watch.cells) { watch.fade() }
    LaunchedEffect(watch, watch.heardAt) { watch.forgetAgent() }
    TableLiveChanges(session, tableId) {
        watch.heard()
        reload()
    }
    return watch
}
