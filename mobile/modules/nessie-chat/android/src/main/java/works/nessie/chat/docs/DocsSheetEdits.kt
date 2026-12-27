package works.nessie.chat

import android.content.ClipData
import android.content.ClipboardManager
import java.util.UUID
import kotlin.math.roundToInt
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.NessieSheetCell
import works.nessie.ui.NessieSheetRange

/*
 * Everything a person can do to the cells, the lines and the sheets. Each is one named operation for the server,
 * which knows what it does to formulas. The same commands live in ios/Docs/DocsSheetEdits.swift.
 */

private const val SMALLEST_LINE = 8
private const val LARGEST_LINE = 2_000

private fun operation(kind: String): JSONObject = JSONObject().put("kind", kind)

// Typing

internal fun DocsSheetSession.select(range: NessieSheetRange) {
    val picked = draft.pick(range)
    if (picked != null) {
        draft = picked
        presence.moved()
        return
    }
    if (draft.isEditing) commit(moving = false)
    selection = range
    presence.moved()
}

internal fun DocsSheetSession.edit(cell: NessieSheetCell) {
    if (!canWrite || isMoving || draft.isEditing) return
    draft = DocsSheetDraft(isEditing = true, cell = cell, text = content(cell))
    reader.launch { presence.became(true) }
}

/** Writes what was typed, and goes one cell down as the return key does everywhere. */
internal fun DocsSheetSession.commit(moving: Boolean = true) {
    if (!draft.isEditing) return
    val typed = draft
    cancel()
    if (typed.text != content(typed.cell)) {
        val values = JSONArray().put(JSONArray().put(typed.text))
        write(
            listOf(
                operation("setCells").put("sheet", sheet).put("row", typed.cell.row)
                    .put("column", typed.cell.column).put("values", values),
            ),
            DocsSheetPreview.Typed(mapOf(typed.cell to typed.text)),
        )
    }
    if (moving && typed.cell.row < rows) selection = NessieSheetRange(typed.cell.copy(row = typed.cell.row + 1))
    presence.moved()
}

internal fun DocsSheetSession.cancel() {
    if (!draft.isEditing) return
    draft = DocsSheetDraft()
    reader.launch { presence.became(false) }
}

// Cells

internal fun DocsSheetSession.apply(style: DocsSheetStyle) = write(
    listOf(operation("style").put("sheet", sheet).put("range", wire()).put("style", style.json())),
    DocsSheetPreview.Styled(selection, style),
)

/** [what] is `contents`, `formatting` or `all`. */
internal fun DocsSheetSession.clear(what: String) = write(
    listOf(operation("clear").put("sheet", sheet).put("range", wire()).put("what", what)),
    DocsSheetPreview.Cleared(selection, what),
)

internal fun DocsSheetSession.decimals(step: Int) {
    DocsSheetRules.decimals(style.numberFormat ?: "general", step)?.let { apply(DocsSheetStyle(numberFormat = it)) }
}

/** Cells copied in this app, so that a paste brings their formulas and their look and not only their text. */
private class DocsSheetClip(
    /** The label the clipboard carries. Another label means something else was copied since. */
    val label: String,
    val pageId: String, val sheet: Int, val range: NessieSheetRange, val isCut: Boolean,
) {
    companion object {
        var held: DocsSheetClip? = null
    }
}

/** Puts the values on the clipboard for other apps, and remembers the cells themselves for a paste here. */
internal suspend fun DocsSheetSession.copy(clipboard: ClipboardManager, cutting: Boolean) {
    val known = layout ?: return
    val open = sheet
    val range = DocsSheetRules.copied(selection, rows, columns, known.usedRows, known.usedColumns)
    val wide = minOf(range.right, range.left + DocsSheetRules.CELL_LIMIT - 1)
    val deep = minOf(range.bottom, range.top + DocsSheetRules.CELL_LIMIT / (wide - range.left + 1) - 1)
    try {
        val shown = NessieSheetRange(range.top, range.left, deep, wide)
        val window = DocsSheetWindow.of(read(path.window(open, shown)), fontSize)
        val table = (shown.top..shown.bottom).map { row ->
            (shown.left..shown.right).map { column -> window.cells[NessieSheetCell(row, column)]?.text.orEmpty() }
        }
        val clip = DocsSheetClip("cells-" + UUID.randomUUID(), pageId, open, range, cutting)
        clipboard.setPrimaryClip(ClipData.newPlainText(clip.label, DocsSheetRules.text(table)))
        DocsSheetClip.held = clip
    } catch (error: CancellationException) {
        throw error
    } catch (_: Exception) {
        refusal = page.sheets("needsConnection")
    }
}

internal fun DocsSheetSession.paste(clipboard: ClipboardManager) {
    val place = selection.first
    val clip = DocsSheetClip.held
    val label = clipboard.primaryClipDescription?.label?.toString()
    if (clip != null && clip.pageId == pageId && clip.label == label) {
        write(
            listOf(
                operation("copy").put("sheet", clip.sheet).put("range", DocsSheetRules.json(clip.range))
                    .put("toSheet", sheet).put("toRow", place.row).put("toColumn", place.column)
                    .put("cut", clip.isCut),
            ),
        )
        // Cells that were cut are pasted once.
        if (clip.isCut) DocsSheetClip.held = null
        return
    }
    val text = clipboard.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.text?.toString().orEmpty()
    val table = DocsSheetRules.table(text)
    val width = table.firstOrNull()?.size ?: 0
    if (width == 0) return
    if (table.size * width > DocsSheetRules.CELL_LIMIT) {
        refusal = page.sheets("refused.tooLarge")
        return
    }
    val typed = table.flatMapIndexed { down, row ->
        row.mapIndexed { across, value -> NessieSheetCell(place.row + down, place.column + across) to value }
    }.toMap()
    val values = JSONArray(table.map { JSONArray(it) })
    write(
        listOf(
            operation("setCells").put("sheet", sheet).put("row", place.row).put("column", place.column)
                .put("values", values),
        ),
        DocsSheetPreview.Typed(typed),
    )
    selection = NessieSheetRange(
        place, NessieSheetCell(place.row + table.size - 1, place.column + width - 1),
    )
}

// Rows and columns

/** The selected rows, or columns. */
internal fun DocsSheetSession.lines(axis: DocsSheetAxis): IntRange =
    if (axis == DocsSheetAxis.Rows) selection.top..selection.bottom else selection.left..selection.right

private val IntRange.length: Int get() = last - first + 1

internal fun DocsSheetSession.insert(axis: DocsSheetAxis, after: Boolean) {
    val chosen = lines(axis)
    val start = if (after) chosen.last + 1 else chosen.first
    structure(operation("insertLines").put("axis", axis.word).put("start", start).put("count", chosen.length))
}

internal fun DocsSheetSession.delete(axis: DocsSheetAxis) {
    val chosen = lines(axis)
    structure(
        operation("deleteLines").put("axis", axis.word).put("start", chosen.first).put("count", chosen.length),
    )
}

internal fun DocsSheetSession.move(axis: DocsSheetAxis, delta: Int) {
    val chosen = lines(axis)
    if (chosen.first + delta < 1) return
    val isMoved = structure(
        operation("moveLines").put("axis", axis.word).put("start", chosen.first).put("count", chosen.length)
            .put("delta", delta),
    )
    if (!isMoved) return
    val down = if (axis == DocsSheetAxis.Rows) delta else 0
    val across = delta - down
    selection = NessieSheetRange(
        selection.top + down, selection.left + across, selection.bottom + down, selection.right + across,
    )
}

internal fun DocsSheetSession.hide(axis: DocsSheetAxis, hidden: Boolean) {
    val chosen = lines(axis)
    write(
        listOf(
            operation("setHidden").put("sheet", sheet).put("axis", axis.word).put("start", chosen.first)
                .put("count", chosen.length).put("hidden", hidden),
        ),
    )
}

/** Sizes are the engine's pixels, which the grid draws as dp. */
internal fun DocsSheetSession.resize(axis: DocsSheetAxis, range: IntRange, size: Double) {
    if (!canWrite || isMoving) return
    val whole = size.roundToInt().coerceIn(SMALLEST_LINE, LARGEST_LINE)
    layout = layout?.resized(axis, range, whole.toDouble())
    write(
        listOf(
            operation("resize").put("sheet", sheet).put("axis", axis.word).put("start", range.first)
                .put("count", range.length).put("size", whole),
        ),
    )
}

internal fun DocsSheetSession.freeze(rows: Int, columns: Int) = write(
    listOf(
        operation("freeze").put("sheet", sheet).put("axis", "rows").put("count", rows),
        operation("freeze").put("sheet", sheet).put("axis", "columns").put("count", columns),
    ),
)

internal data class DocsSheetSortKey(val column: Int, val isDescending: Boolean = false)

internal fun DocsSheetSession.sort(range: NessieSheetRange, keys: List<DocsSheetSortKey>, hasHeader: Boolean) {
    val known = layout ?: return
    val used = DocsSheetRules.used(range, known.usedRows, known.usedColumns)
    val order = keys.map {
        JSONObject().put("column", it.column).put("direction", if (it.isDescending) "desc" else "asc")
    }
    structure(
        operation("sort").put("range", DocsSheetRules.json(used)).put("hasHeader", hasHeader)
            .put("keys", JSONArray(order)),
    )
}

// Sheets

internal fun DocsSheetSession.addSheet() {
    // It is made at the end, and a person who makes a sheet wants to be in it.
    if (structure(operation("addSheet"), onSheet = false)) opening = layout?.tabs?.size
}

internal fun DocsSheetSession.duplicate(tab: DocsSheetTab) {
    structure(operation("duplicateSheet").put("sheet", tab.index))
}

internal fun DocsSheetSession.delete(tab: DocsSheetTab) {
    structure(operation("deleteSheet").put("sheet", tab.index))
}

internal fun DocsSheetSession.rename(tab: DocsSheetTab, name: String) {
    structure(operation("renameSheet").put("sheet", tab.index).put("name", name))
}

internal fun DocsSheetSession.move(tab: DocsSheetTab, step: Int) {
    structure(operation("moveSheet").put("sheet", tab.index).put("to", tab.index + step))
}

internal fun DocsSheetSession.hide(tab: DocsSheetTab, hidden: Boolean) =
    write(listOf(operation("setSheetHidden").put("sheet", tab.index).put("hidden", hidden)))

/** An empty [color] takes it away. */
internal fun DocsSheetSession.color(tab: DocsSheetTab, color: String) {
    val value: Any = color.ifEmpty { JSONObject.NULL }
    write(listOf(operation("setSheetColor").put("sheet", tab.index).put("color", value)))
}

// Undo

internal fun DocsSheetSession.undo() {
    // Offline, the newest change may never have left: then it is simply not sent.
    val without = if (isOffline) queue.takeBack() else null
    if (without != null) queue = without else step(DocsSheetChange.Undo)
}

internal fun DocsSheetSession.redo() = step(DocsSheetChange.Redo)

private fun DocsSheetSession.step(change: DocsSheetChange) {
    if (!canWrite || isWorking || queue.isMoving && !queue.isStepping) return
    if (isOffline) {
        refusal = page.sheets("needsConnection")
        return
    }
    cancel()
    // What it brings back may be rows, so nothing is typed until it has been read.
    queue = queue.add(change, sheet, moves = true)
    send()
}

// Writing

private fun DocsSheetSession.wire(): JSONObject = DocsSheetRules.json(DocsSheetRules.wire(selection, rows, columns))

private fun DocsSheetSession.write(operations: List<JSONObject>, preview: DocsSheetPreview? = null) {
    if (!canWrite || isMoving) return
    refusal = null
    queue = queue.add(DocsSheetChange.Edit(operations), sheet, preview)
    send()
}

/**
 * A change after which a cell may have another name. It travels alone, and only with a connection: whatever was
 * typed on top of it could not be placed until it has landed. False when it was not made.
 */
private fun DocsSheetSession.structure(operation: JSONObject, onSheet: Boolean = true): Boolean {
    if (!canWrite || isMoving) return false
    if (isOffline) {
        refusal = page.sheets("needsConnection")
        return false
    }
    // What is being typed belongs to the sheet as it is now.
    commit(moving = false)
    refusal = null
    if (onSheet && !operation.has("sheet")) operation.put("sheet", sheet)
    queue = queue.add(DocsSheetChange.Edit(listOf(operation)), sheet, moves = true)
    send()
    return true
}
