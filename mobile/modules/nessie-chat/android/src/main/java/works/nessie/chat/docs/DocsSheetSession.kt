package works.nessie.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.NessieSheetCell
import works.nessie.ui.NessieSheetRange
import works.nessie.ui.NessieSheetValue

/**
 * One open spreadsheet: what is on the screen, what is on its way to the server, and who else is in it.
 * The server owns the workbook and calculates it; nothing here knows what a formula means.
 * The same rules live in ios/Docs/DocsSheetSession.swift.
 */
internal class DocsSheetSession(val page: PageSession, val pageId: String) {
    var layout by mutableStateOf<DocsSheetLayout?>(null)
    var cells by mutableStateOf(emptyMap<NessieSheetCell, DocsSheetCell>())
    var queue by mutableStateOf(DocsSheetQueue())
    var selection by mutableStateOf(FIRST)
    var rows by mutableIntStateOf(DocsSheetRules.BLOCK_ROWS)
    var columns by mutableIntStateOf(DocsSheetRules.BLOCK_COLUMNS)
    var isOffline by mutableStateOf(false)

    /** Why the last change was refused, and why the sheet could not be read. */
    var refusal by mutableStateOf<String?>(null)
    var failure by mutableStateOf<String?>(null)

    /** The version the server saved before a change that takes a lot away. */
    var savedVersion by mutableStateOf<String?>(null)
    var filter by mutableStateOf<DocsSheetFilter?>(null)
    var find by mutableStateOf(DocsSheetFind())

    /** A change that is not one of the grid's: a filter, a replacement, a version. */
    var isWorking by mutableStateOf(false)
    var draft by mutableStateOf(DocsSheetDraft())

    /** What the last answer said can be undone and redone; the layout says it when the sheet is opened. */
    var undoable by mutableStateOf<Pair<Boolean, Boolean>?>(null)

    /** The sheet a person asked for, until its layout is here. */
    private var wanted by mutableStateOf<Int?>(null)

    val presence = DocsPresence(page, pageId)
    val path = DocsSheetPath(pageId)

    /** Reading ends with the screen. What is on its way to the server does not. */
    val reader = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    val sender = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    var sending: Job? = null
    var soon: Job? = null

    /** Counts what may have changed the sheet; a block read before the last of them is read again. */
    var epoch = 0
    var layoutAt = -1

    /** The newest state heard of. */
    var head = 0

    /** A sheet is being made: how many there were before it. It is opened when it is there. */
    var opening: Int? = null
    var visible: List<NessieSheetRange> = emptyList()
        private set
    private val readAt = mutableMapOf<DocsSheetBlock, Int>()
    private var reading: Job? = null
    private var again: Job? = null

    val sheet: Int get() = wanted ?: layout?.sheet ?: 0
    val canWrite: Boolean get() = layout?.canWrite == true

    /** Rows, columns or sheets are moving: a cell named now could be another one a moment later. */
    val isMoving: Boolean get() = queue.isMoving || isWorking
    val canUndo: Boolean get() = canWrite && (!queue.isEmpty || undoable?.first ?: (layout?.canUndo == true))
    val canRedo: Boolean get() = canWrite && (undoable?.second ?: (layout?.canRedo == true))
    val fontSize: Double get() = layout?.fontSize ?: 0.0

    /** The calculated cell with whatever is on its way laid over it. */
    fun value(cell: NessieSheetCell): NessieSheetValue? {
        val held = cells[cell]
        val isMarked = find.marks(cell, sheet)
        val waiting = queue.preview(cell, sheet)
        if (waiting == null) {
            if (!isMarked) return held?.shown
            return (held?.shown ?: NessieSheetValue("")).copy(isMarked = true)
        }
        var look = if (waiting.isPlain) DocsSheetLook() else held?.look ?: DocsSheetLook()
        waiting.style?.let { look = look.copy(style = look.style.with(it)) }
        val typed = waiting.text?.let {
            val isNumber = it.toDoubleOrNull() != null && it.last().isDigit()
            if (isNumber) NessieSheetValue.Kind.Number else NessieSheetValue.Kind.Text
        }
        return NessieSheetValue(
            waiting.text ?: held?.text.orEmpty(), typed ?: held?.shown?.kind ?: NessieSheetValue.Kind.Text,
            look = look.drawn(fontSize), isMarked = isMarked, isPending = waiting.text != null,
        )
    }

    /** What is in a cell, for the formula line. */
    fun content(cell: NessieSheetCell): String =
        queue.preview(cell, sheet)?.text ?: cells[cell]?.content.orEmpty()

    /** How the first selected cell is asked to look, for the controls that show it. */
    val style: DocsSheetStyle
        get() {
            val held = cells[selection.first]?.look?.style ?: DocsSheetStyle()
            val waiting = queue.preview(selection.first, sheet) ?: return held
            return (if (waiting.isPlain) DocsSheetStyle() else held).with(waiting.style ?: DocsSheetStyle())
        }

    fun show(ranges: List<NessieSheetRange>) {
        visible = ranges
        grow()
        if (ranges.isNotEmpty() && needsReading) refresh()
    }

    fun open(index: Int) {
        if (index == sheet) return
        wanted = index
        selection = FIRST
        draft = DocsSheetDraft()
        forget()
        refresh()
        presence.moved()
    }

    /** Drops what was read. Whatever is on its way stays on its way. */
    private fun forget() {
        cells = emptyMap()
        readAt.clear()
        rows = DocsSheetRules.BLOCK_ROWS
        columns = DocsSheetRules.BLOCK_COLUMNS
        filter = null
        epoch += 1
        layoutAt = -1
    }

    /** Something changed the workbook: everything on the screen is read again, and the rest when it is shown. */
    fun changed() {
        epoch += 1
        refresh()
    }

    /** The screen is gone: nothing is read any more. */
    fun close() {
        reader.cancel()
    }

    val needsReading: Boolean get() = layoutAt < epoch || stale().isNotEmpty()

    private fun stale(): List<DocsSheetBlock> {
        val shown = visible.ifEmpty { listOf(NessieSheetRange(1, 1, 40, 12)) }
        return DocsSheetRules.blocks(shown).filter { (readAt[it] ?: -1) < epoch }
    }

    /** Reads what is out of date, once at a time. What changes meanwhile is read in the next round. */
    fun refresh(): Job {
        reading?.takeIf { it.isActive }?.let { return it }
        val job = reader.launch(start = CoroutineStart.LAZY) {
            while (needsReading && page.active()) if (!readOnce()) break
        }
        reading = job
        job.start()
        return job
    }

    suspend fun read(address: String): JSONObject =
        withContext(PageReadMode(forceNetwork = true)) { page.get(address) }

    private suspend fun readOnce(): Boolean {
        val now = epoch
        try {
            if (layoutAt < now) {
                val next = DocsSheetLayout.of(read(path.layout(wanted ?: layout?.sheet)))
                // Older than a change that has landed since it was asked for.
                if (next.headSeq < head || !take(next)) return true
                if (now == epoch) layoutAt = now
                readFilter(next.sheet)
            }
            val open = sheet
            var oldest = Int.MAX_VALUE
            for (block in stale()) {
                val window = DocsSheetWindow.of(read(path.window(open, block.range)), fontSize)
                // Read for a sheet that is no longer open, or older than a change that has landed since.
                if (open != sheet || window.headSeq < head) return true
                if (window.headSeq > head) {
                    head = window.headSeq
                    // Somebody wrote between two blocks: they have to come from one state.
                    if (oldest != Int.MAX_VALUE) epoch += 1
                }
                oldest = minOf(oldest, window.headSeq)
                merge(window, whole = true)
                readAt[block] = now
            }
            if (oldest != Int.MAX_VALUE && now == epoch) queue = queue.read(oldest)
            failure = null
            if (sending == null) isOffline = false
            return true
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            return missed(error)
        }
    }

    /** True when there is something else to read right away. */
    private fun missed(error: Exception): Boolean {
        val refused = error.refusedDefinitively
        if (refused && error.refusalStatus == 400 && layout != null && sheet != 0) {
            // The sheet that was open is gone.
            wanted = 0
            forget()
            return true
        }
        if (refused) {
            layout = null
            cells = emptyMap()
            failure = page.sheets("loadFailed")
        } else if (layout == null) {
            failure = page.sheets("loadFailed")
        } else {
            // What is on the screen stays there while it is asked for again.
            isOffline = true
            again?.cancel()
            again = reader.launch {
                delay(5_000)
                refresh()
            }
        }
        return false
    }

    /** False when the sheet that was open now stands somewhere else, and has to be read there. */
    private fun take(next: DocsSheetLayout): Boolean {
        val open = layout?.tab
        if (wanted == null && open != null && next.tab?.name != open.name) {
            val moved = next.tabs.firstOrNull { it.name == open.name }
            if (moved != null) {
                wanted = moved.index
                return false
            }
        }
        val before = opening
        if (before != null && next.tabs.size > before) {
            opening = null
            selection = FIRST
            forget()
            wanted = next.tabs.last().index
            return false
        }
        if (layout?.sheet != next.sheet) readAt.clear()
        wanted = null
        undoable = null
        layout = next
        head = maxOf(head, next.headSeq)
        grow()
        return true
    }

    fun merge(window: DocsSheetWindow, whole: Boolean) {
        if (window.sheet != sheet) return
        val kept = if (whole) cells.filterKeys { it !in window.range } else cells
        cells = kept + window.cells
    }

    private fun grow() {
        val used = layout
        val nextRows = DocsSheetRules.offered(
            maxOf(used?.usedRows ?: 0, selection.top), visible.maxOfOrNull { it.bottom } ?: 0, rows,
            DocsSheetRules.BLOCK_ROWS, DocsSheetRules.LAST_ROW,
        )
        val nextColumns = DocsSheetRules.offered(
            maxOf(used?.usedColumns ?: 0, selection.left), visible.maxOfOrNull { it.right } ?: 0, columns,
            DocsSheetRules.BLOCK_COLUMNS, DocsSheetRules.LAST_COLUMN,
        )
        if (nextRows == rows && nextColumns == columns) return
        // A whole column stays whole when the sheet gets longer.
        val allRows = selection.top == 1 && selection.bottom >= rows
        val allColumns = selection.left == 1 && selection.right >= columns
        rows = nextRows
        columns = nextColumns
        if (allRows || allColumns) {
            selection = NessieSheetRange(
                selection.top, selection.left, if (allRows) nextRows else selection.bottom,
                if (allColumns) nextColumns else selection.right,
            )
        }
    }

    companion object {
        val FIRST = NessieSheetRange(NessieSheetCell(1, 1))
    }
}

internal val NessieSheetRange.size: Int get() = (bottom - top + 1) * (right - left + 1)
