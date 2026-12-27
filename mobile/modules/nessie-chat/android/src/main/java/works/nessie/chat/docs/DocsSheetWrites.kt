package works.nessie.chat

import java.util.UUID
import org.json.JSONObject
import works.nessie.ui.NessieSheetCell
import works.nessie.ui.NessieSheetRange

/** A bounded replace may stop early even when every attempted cell was accepted. */
internal data class DocsSheetReplacement(
    val applied: Int,
    val refused: List<String>,
    val truncated: Boolean,
) {
    fun message(text: (String, Map<String, String>) -> String): String {
        val fields = mutableMapOf("replaced" to applied.toString())
        if (refused.isNotEmpty()) {
            fields["refused"] = refused.size.toString()
            fields["details"] = refused.take(3).joinToString(", ")
        }
        val summary = text(if (refused.isEmpty()) "find.replaced" else "find.replacedSome", fields)
        return if (truncated) summary + " " + text("find.remainingMatches", emptyMap()) else summary
    }
}

/** How cells are asked to look. What is null stays as it is. The same rules live in ios/Docs/DocsSheetWrites.swift. */
internal data class DocsSheetStyle(
    val bold: Boolean? = null,
    val italic: Boolean? = null,
    val underline: Boolean? = null,
    val strike: Boolean? = null,
    /** `#rrggbb`, or empty to go back to the ordinary colour. */
    val fontColor: String? = null,
    val background: String? = null,
    val fontSize: Double? = null,
    val hAlign: String? = null,
    val vAlign: String? = null,
    val wrap: Boolean? = null,
    val numberFormat: String? = null,
    val borders: DocsSheetBorders? = null,
) {
    fun json(): JSONObject {
        val found = JSONObject()
        fun say(name: String, value: Any?) {
            if (value != null) found.put(name, value)
        }
        say("bold", bold)
        say("italic", italic)
        say("underline", underline)
        say("strike", strike)
        say("fontColor", fontColor?.ifEmpty { JSONObject.NULL })
        say("background", background?.ifEmpty { JSONObject.NULL })
        say("fontSize", fontSize?.toInt())
        say("hAlign", hAlign)
        say("vAlign", vAlign)
        say("wrap", wrap)
        say("numberFormat", numberFormat)
        say("borders", borders?.let {
            JSONObject().put("edges", it.edges).put("style", it.style).put("color", it.color)
        })
        return found
    }

    /** This look with another laid over it. */
    fun with(over: DocsSheetStyle) = DocsSheetStyle(
        over.bold ?: bold, over.italic ?: italic, over.underline ?: underline, over.strike ?: strike,
        over.fontColor ?: fontColor, over.background ?: background, over.fontSize ?: fontSize,
        over.hAlign ?: hAlign, over.vAlign ?: vAlign, over.wrap ?: wrap, over.numberFormat ?: numberFormat,
        over.borders ?: borders,
    )
}

internal data class DocsSheetBorders(
    /** all, outer, inner, top, right, bottom, left or none. */
    val edges: String,
    /** thin, medium, thick, double or dotted. */
    val style: String = "thin",
    val color: String = "#000000",
)

/** What a change looks like here until the server has calculated it. */
internal sealed interface DocsSheetPreview {
    data class Typed(val cells: Map<NessieSheetCell, String>) : DocsSheetPreview
    data class Styled(val range: NessieSheetRange, val style: DocsSheetStyle) : DocsSheetPreview

    /** [what] is contents, formatting or all. */
    data class Cleared(val range: NessieSheetRange, val what: String) : DocsSheetPreview
}

/** What the changes on their way do to one cell. */
internal data class DocsSheetOverlay(
    val text: String? = null,
    val style: DocsSheetStyle? = null,
    /** The look it had is taken away first. */
    val isPlain: Boolean = false,
)

internal sealed interface DocsSheetChange {
    class Edit(val operations: List<JSONObject>) : DocsSheetChange
    data object Undo : DocsSheetChange
    data object Redo : DocsSheetChange
}

/** One change on its way to the server. Its id is made once and kept, so a repeat is answered, never applied twice. */
internal data class DocsSheetWrite(
    val id: String,
    val change: DocsSheetChange,
    val sheet: Int,
    /** The state the person was looking at, and their own changes they were already looking at on top of it. */
    val base: Int,
    val own: List<String>,
    val preview: DocsSheetPreview? = null,
    /** It moves rows, columns or sheets, so nothing else is written until it has landed and been read back. */
    val moves: Boolean = false,
    /** Left the device at least once: the server may have it even if no answer came. */
    val tried: Boolean = false,
)

/** The changes a person made, in order, and what the server has to know about the state they were made in. */
internal data class DocsSheetQueue(
    val waiting: List<DocsSheetWrite> = emptyList(),
    /** The last state read whole, and this person's changes that landed after it. */
    val base: Int = 0,
    val landed: List<String> = emptyList(),
    /** Every change made here, to know one's own among the live ones. */
    val made: Set<String> = emptySet(),
) {
    val isEmpty: Boolean get() = waiting.isEmpty()
    val isMoving: Boolean get() = waiting.any { it.moves }

    /** Only steps back and forward are on their way, and another one can follow them. */
    val isStepping: Boolean get() = waiting.none { it.change is DocsSheetChange.Edit }

    fun add(
        change: DocsSheetChange, sheet: Int, preview: DocsSheetPreview? = null, moves: Boolean = false,
        id: String = UUID.randomUUID().toString(),
    ): DocsSheetQueue {
        val write = DocsSheetWrite(id, change, sheet, base, landed + waiting.map { it.id }, preview, moves)
        return copy(waiting = waiting + write, made = made + id)
    }

    fun sending(): DocsSheetQueue =
        if (waiting.isEmpty()) this else copy(waiting = listOf(waiting[0].copy(tried = true)) + waiting.drop(1))

    /**
     * Whether a change that landed as [seq] is the next state after what the person sees. Not when somebody
     * else wrote as well: their change still has to be read.
     */
    fun isNext(seq: Int?): Boolean = seq == null || seq == base + landed.size + 1

    /** The server has it. */
    fun land(id: String, seq: Int?): DocsSheetQueue = when {
        seq == null -> this
        isNext(seq) -> copy(base = seq, landed = emptyList())
        else -> copy(landed = landed + id)
    }

    fun remove(id: String): DocsSheetQueue = copy(waiting = waiting.filter { it.id != id })

    /** Everything on the screen has been read again, and none of it is older than [seq]. */
    fun read(seq: Int): DocsSheetQueue = if (seq > base) copy(base = seq, landed = emptyList()) else this

    /** Without the newest change, if that never left the device. Null when it did. */
    fun takeBack(): DocsSheetQueue? =
        if (waiting.isEmpty() || waiting.last().tried) null else copy(waiting = waiting.dropLast(1))

    fun clear(): DocsSheetQueue = copy(waiting = emptyList())

    /** A cell as it will be once everything on its way has landed. Null says nothing on its way touches it. */
    fun preview(cell: NessieSheetCell, sheet: Int): DocsSheetOverlay? {
        var over: DocsSheetOverlay? = null
        for (write in waiting) {
            if (write.sheet != sheet) continue
            val now = over ?: DocsSheetOverlay()
            when (val preview = write.preview) {
                is DocsSheetPreview.Typed -> preview.cells[cell]?.let { over = now.copy(text = it) }
                is DocsSheetPreview.Styled -> if (cell in preview.range) {
                    over = now.copy(style = (now.style ?: DocsSheetStyle()).with(preview.style))
                }
                is DocsSheetPreview.Cleared -> if (cell in preview.range) {
                    val text = if (preview.what == "formatting") now.text else ""
                    over = if (preview.what == "contents") now.copy(text = text)
                        else DocsSheetOverlay(text, style = null, isPlain = true)
                }
                null -> Unit
            }
        }
        return over
    }
}

/**
 * What a person is typing into a cell. While they write a formula, a tap on the sheet puts the name of the cell
 * into it instead of leaving it.
 */
internal data class DocsSheetDraft(
    val isEditing: Boolean = false,
    val cell: NessieSheetCell = NessieSheetCell(1, 1),
    val text: String = "",
    /** The cells whose name was put in last, while they can still be changed by another tap or by the handles. */
    val picked: NessieSheetRange? = null,
    private val before: String = "",
) {
    /** The draft with the name of those cells in it. Null when the tap means something else. */
    fun pick(range: NessieSheetRange): DocsSheetDraft? {
        if (!isEditing) return null
        val last = picked
        return when {
            last != null && text == before + last.name -> copy(text = before + range.name, picked = range)
            DocsSheetRules.takesReference(text) -> copy(text = text + range.name, picked = range, before = text)
            else -> null
        }
    }
}
