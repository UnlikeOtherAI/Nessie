package works.nessie.ui

import androidx.compose.animation.core.AnimationState
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.animateDecay
import androidx.compose.animation.splineBasedDecay
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitTouchSlopOrCancellation
import androidx.compose.foundation.gestures.drag
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.AwaitPointerEventScope
import androidx.compose.ui.input.pointer.PointerId
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.changedToUp
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.input.pointer.util.addPointerInputChange
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

private fun Offset.toPoint() = SheetPoint(x.toDouble(), y.toDouble())

/** Where a sheet is scrolled to, and what a finger on it does. The host's callbacks are kept up to date. */
internal class SheetState(private val scope: CoroutineScope) {
    /** Read while drawing, so scrolling draws again without composing again. */
    var view: SheetViewport by mutableStateOf(SheetViewport())
    var selection: NessieSheetRange? by mutableStateOf(null)
    var onSelect: (NessieSheetRange) -> Unit = {}
    var onEdit: ((NessieSheetCell) -> Unit)? = null
    var onResize: ((IntRange, Double) -> Unit)? = null
    var records: NessieSheetRecords? = null
    var value: (NessieSheetCell) -> NessieSheetValue? = { null }

    /** Pixels for one of the sheet's own points, with the reader's text size in it. */
    var scale = 1.0
    private var columns = NessieSheetAxis(1, 1.0)
    private var rows = NessieSheetAxis(1, 1.0)
    private var fling: Job? = null

    /** The selection the host was last told, so the host's own changes can be scrolled to. */
    private var told: NessieSheetRange? = null

    private sealed interface Grip {
        /** The corner that stays where it is while the other follows the finger. */
        class Selection(val anchor: NessieSheetCell) : Grip
        class Width(val columns: IntRange, val before: Double) : Grip
    }

    fun update(next: SheetViewport, rows: NessieSheetAxis, columns: NessieSheetAxis, scale: Double) {
        val first = selection?.first
        val before = view
        val wasShown = first != null && before.shown.any { first in it }
        this.scale = scale
        this.rows = rows
        this.columns = columns
        val moved = next.copy(rows = rows.scaled(scale), columns = columns.scaled(scale)).scrolledTo(before.scroll)
        // The keyboard takes half of the sheet: the cell being typed into stays in sight.
        view = if (wasShown && moved.height != before.height) moved.revealing(first) else moved
    }

    fun show(range: NessieSheetRange?) {
        val jump = range != told && range != selection
        selection = range
        told = range
        if (jump && range != null && view.width > 0) view = view.revealing(range.first)
    }

    fun scrollBy(x: Double, y: Double): Boolean {
        val next = view.scrolledTo(SheetPoint(view.scroll.x + x, view.scroll.y + y))
        if (next.scroll == view.scroll) return false
        view = next
        return true
    }

    /** The first tap selects a cell and the second one edits it. */
    fun activate(hit: SheetHit) {
        val rows = view.rows.count
        val columns = view.columns.count
        if (records?.let { answer(hit, it) } == true) return
        when (hit) {
            is SheetHit.Footing -> Unit
            SheetHit.Corner -> select(NessieSheetRange(1, 1, rows, columns))
            is SheetHit.Column -> select(NessieSheetRange(1, hit.index, rows, hit.index))
            is SheetHit.Row -> select(NessieSheetRange(hit.index, 1, hit.index, columns))
            is SheetHit.Cell -> {
                val range = NessieSheetRange(hit.cell)
                if (selection == range) onEdit?.invoke(hit.cell) else select(range)
            }
        }
    }

    /** What a table of records does with a touch that a spreadsheet would select by. */
    private fun answer(hit: SheetHit, records: NessieSheetRecords): Boolean {
        when (hit) {
            SheetHit.Corner -> records.onTick?.invoke(null)
            is SheetHit.Column -> records.onHeading(hit.index)
            is SheetHit.Row -> {
                val tick = records.onTick ?: return false
                tick(hit.index)
            }
            is SheetHit.Footing -> records.onFooting?.invoke(hit.column)
            is SheetHit.Cell -> {
                // A box is ticked by the first touch, as a box is anywhere else.
                val edit = onEdit ?: return false
                if (value(hit.cell)?.kind != NessieSheetValue.Kind.Check) return false
                select(NessieSheetRange(hit.cell))
                edit(hit.cell)
            }
        }
        return true
    }

    /** Past the last column of a table there is nothing to press. */
    private fun tap(point: SheetPoint) {
        if (records != null && point.x > view.rowHead + view.columns.length - view.scroll.x) return
        activate(view.hit(point))
    }

    private fun select(range: NessieSheetRange) {
        if (range == selection) return
        selection = range
        told = range
        onSelect(range)
    }

    /** Grows or shrinks the selection at its end, for a person who cannot hold its handles. */
    fun extend(rows: Int, columns: Int): Boolean {
        val range = selection ?: return false
        val end = NessieSheetCell(
            if (rows == 0) range.bottom else view.rows.step(range.bottom, rows),
            if (columns == 0) range.right else view.columns.step(range.right, columns),
        )
        if (end.row < range.top || end.column < range.left) return false
        select(NessieSheetRange(range.first, end))
        return true
    }

    fun widen(column: Int, by: Double): Boolean {
        if (onResize == null) return false
        resize(column..column, view.columns.sizeOf(column) + by * scale, ended = true)
        return true
    }

    /** Widths are told in the sheet's own points, without the reader's text size in them. */
    private fun resize(range: IntRange, width: Double, ended: Boolean) {
        val asked = (width / scale).roundToInt().toDouble()
        val plain = records?.let { asked.coerceIn(it.widths) } ?: maxOf(NessieSpace.s16.value.toDouble(), asked)
        val next = columns.resized(range, plain)
        view = view.copy(columns = next.scaled(scale)).scrolledTo(view.scroll)
        if (ended) {
            columns = next
            onResize?.invoke(range, plain)
        }
    }

    private fun gripAt(point: SheetPoint, reach: Double): Grip? {
        if (records != null && onResize != null && point.y < view.columnHead) {
            return view.columnWithEdgeAt(point.x, reach)?.let { Grip.Width(it..it, view.columns.sizeOf(it)) }
        }
        val range = selection ?: return null
        val edge = view.edgeOf(range.right)
        if (onResize != null && range.coversRows(view.rows.count) && point.y < view.columnHead &&
            edge != null && abs(point.x - edge) < reach) {
            return Grip.Width(range.left..range.right, view.columns.sizeOf(range.right))
        }
        fun near(place: SheetPoint?) =
            place != null && abs(place.x - point.x) < reach && abs(place.y - point.y) < reach
        val (first, last) = view.handles(range)
        // The last handle wins where both can be held: a small cell usually grows down and to the right.
        return when {
            near(last) -> Grip.Selection(range.first)
            near(first) -> Grip.Selection(range.last)
            else -> null
        }
    }

    suspend fun listen(input: PointerInputScope) = with(input) {
        val reach = NessieSize.touchTarget.toPx() / 2.0
        val decay = splineBasedDecay<Offset>(this)
        val push = NessieSpace.s24.toPx().toDouble()
        val step = NessieSpace.s8.toPx().toDouble()
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false)
            val wasMoving = fling?.isActive == true
            fling?.cancel()
            when (val grip = gripAt(down.position.toPoint(), reach)) {
                is Grip.Selection -> {
                    down.consume()
                    stretch(grip.anchor, down.id, down.position, push, step)
                }
                is Grip.Width -> {
                    down.consume()
                    var width = grip.before
                    var moved = false
                    val finished = drag(down.id) {
                        moved = moved || it.positionChange() != Offset.Zero
                        width += it.positionChange().x
                        it.consume()
                        resize(grip.columns, width, ended = false)
                    }
                    // A name reaches to the edges of its column: a touch there that moved nothing opens its menu.
                    if (finished && !moved && records != null) tap(down.position.toPoint())
                    else if (finished) resize(grip.columns, width, ended = true)
                    else view = view.copy(columns = columns.scaled(scale))
                }
                null -> scrollOrTap(down.id, down.position, wasMoving) { speed ->
                    fling = scope.launch {
                        var last = Offset.Zero
                        AnimationState(Offset.VectorConverter, Offset.Zero, speed).animateDecay(decay) {
                            val delta = value - last
                            last = value
                            if (!scrollBy(-delta.x.toDouble(), -delta.y.toDouble()) && delta != Offset.Zero) {
                                cancelAnimation()
                            }
                        }
                    }
                }
            }
        }
    }

    private suspend fun AwaitPointerEventScope.scrollOrTap(
        id: PointerId,
        start: Offset,
        wasMoving: Boolean,
        onFling: (Offset) -> Unit,
    ) {
        val tracker = VelocityTracker()
        val first = awaitTouchSlopOrCancellation(id) { change, over ->
            change.consume()
            scrollBy(-over.x.toDouble(), -over.y.toDouble())
        }
        if (first == null) {
            // Lifted without moving. A tap that only stopped a moving sheet selects nothing.
            val up = currentEvent.changes.firstOrNull { it.id == id }
            if (up != null && up.changedToUp() && !wasMoving) {
                up.consume()
                tap(start.toPoint())
            }
            return
        }
        tracker.addPointerInputChange(first)
        val finished = drag(first.id) {
            tracker.addPointerInputChange(it)
            val moved = it.positionChange()
            it.consume()
            scrollBy(-moved.x.toDouble(), -moved.y.toDouble())
        }
        if (finished) {
            val speed = tracker.calculateVelocity()
            onFling(Offset(speed.x, speed.y))
        }
    }

    /** Holding a handle at the edge keeps the sheet moving under it. */
    private suspend fun AwaitPointerEventScope.stretch(
        anchor: NessieSheetCell,
        id: PointerId,
        start: Offset,
        margin: Double,
        step: Double,
    ) {
        var finger = start.toPoint()
        fun follow() = select(NessieSheetRange(anchor, view.nearest(finger)))
        fun pushed(place: Double, from: Double, to: Double) =
            if (place < from + margin) -step else if (place > to - margin) step else 0.0
        val pusher = scope.launch {
            while (isActive) {
                withFrameNanos { }
                val x = pushed(finger.x, view.rowHead, view.width)
                val y = pushed(finger.y, view.columnHead, view.height)
                if ((x != 0.0 || y != 0.0) && scrollBy(x, y)) follow()
            }
        }
        try {
            drag(id) {
                finger = it.position.toPoint()
                it.consume()
                follow()
            }
        } finally {
            pusher.cancel()
        }
    }
}
