package works.nessie.chat

import androidx.compose.ui.graphics.Color
import org.json.JSONObject
import works.nessie.ui.NessieSheetCell
import works.nessie.ui.NessieSheetEdge
import works.nessie.ui.NessieSheetLook
import works.nessie.ui.NessieSheetRange
import works.nessie.ui.NessieSheetRun
import works.nessie.ui.NessieSheetValue

internal enum class DocsSheetAxis(val word: String) { Rows("rows"), Columns("columns") }

/** One sheet of a workbook, as its tab names it. */
internal data class DocsSheetTab(
    val index: Int,
    val name: String,
    val hidden: Boolean,
    /** `#rrggbb`, or empty. */
    val color: String,
)

/**
 * How one sheet is laid out, and what this person may do in it.
 * The same reading lives in ios/Docs/DocsSheetData.swift.
 */
internal data class DocsSheetLayout(
    val headSeq: Int,
    val canWrite: Boolean,
    val canUndo: Boolean,
    val canRedo: Boolean,
    val tabs: List<DocsSheetTab>,
    val sheet: Int,
    val usedRows: Int,
    val usedColumns: Int,
    val frozenRows: Int,
    val frozenColumns: Int,
    val rowSize: Double,
    val columnSize: Double,
    val fontSize: Double,
    val rowSizes: List<NessieSheetRun>,
    val columnSizes: List<NessieSheetRun>,
) {
    val tab: DocsSheetTab? get() = tabs.firstOrNull { it.index == sheet }

    fun sizes(axis: DocsSheetAxis): List<NessieSheetRun> = if (axis == DocsSheetAxis.Rows) rowSizes else columnSizes

    /** With a size a person has just set, shown before the server has said it. */
    fun resized(axis: DocsSheetAxis, range: IntRange, size: Double): DocsSheetLayout {
        val others = sizes(axis).flatMap {
            listOf(it.copy(end = minOf(it.end, range.first - 1)), it.copy(start = maxOf(it.start, range.last + 1)))
        }.filter { it.start <= it.end }
        val next = others + NessieSheetRun(range.first, range.last, size)
        return if (axis == DocsSheetAxis.Rows) copy(rowSizes = next) else copy(columnSizes = next)
    }

    companion object {
        fun of(value: JSONObject) = DocsSheetLayout(
            headSeq = value.optInt("headSeq"),
            canWrite = value.optBoolean("canWrite"),
            canUndo = value.optBoolean("canUndo"),
            canRedo = value.optBoolean("canRedo"),
            tabs = value.rows("sheets").map {
                DocsSheetTab(it.optInt("index"), it.text("name"), it.optBoolean("hidden"), it.text("color"))
            },
            sheet = value.optInt("sheet"),
            usedRows = value.obj("extent").optInt("rows"),
            usedColumns = value.obj("extent").optInt("columns"),
            frozenRows = value.obj("frozen").optInt("rows"),
            frozenColumns = value.obj("frozen").optInt("columns"),
            rowSize = value.obj("defaultSize").size("row") ?: 24.0,
            columnSize = value.obj("defaultSize").size("column") ?: 100.0,
            fontSize = value.size("defaultFontSize") ?: 13.0,
            rowSizes = runs(value, "rowSizes"),
            columnSizes = runs(value, "columnSizes"),
        )

        private fun runs(value: JSONObject, name: String) = value.rows(name).map {
            NessieSheetRun(it.optInt("start"), it.optInt("end"), it.size("size") ?: 0.0)
        }
    }
}

private fun JSONObject.size(name: String): Double? = (opt(name) as? Number)?.toDouble()
private fun JSONObject.word(name: String): String? = text(name).ifEmpty { null }
private fun JSONObject.set(name: String): Boolean? = true.takeIf { optBoolean(name) }

/** One look of the cells in a window: what it asks for, and what the grid draws. */
internal data class DocsSheetLook(
    val style: DocsSheetStyle = DocsSheetStyle(),
    val top: NessieSheetEdge? = null,
    val right: NessieSheetEdge? = null,
    val bottom: NessieSheetEdge? = null,
    val left: NessieSheetEdge? = null,
) {
    /** What the grid draws. [fontSize] is the ordinary size of the sheet. */
    fun drawn(fontSize: Double): NessieSheetLook {
        val fill = style.background?.let(DocsSheetInk::of)
        val ink = style.fontColor?.let(DocsSheetInk::of)
        // The colour of a cell is the sheet's, not the theme's, so the text on it cannot follow the theme either.
        val contrast = fill?.let { if (it.isLight) Color.Black else Color.White }
        val size = style.fontSize
        return NessieSheetLook(
            bold = style.bold == true,
            italic = style.italic == true,
            underline = style.underline == true,
            strike = style.strike == true,
            textScale = if (size != null && fontSize > 0) (size / fontSize).toFloat() else 1f,
            ink = ink?.color ?: contrast,
            fill = fill?.color,
            side = when (style.hAlign) {
                "left" -> NessieSheetLook.Side.Leading
                "center" -> NessieSheetLook.Side.Center
                "right" -> NessieSheetLook.Side.Trailing
                else -> null
            },
            level = when (style.vAlign) {
                "top" -> NessieSheetLook.Level.Top
                "center" -> NessieSheetLook.Level.Middle
                else -> NessieSheetLook.Level.Bottom
            },
            wraps = style.wrap == true,
            top = top,
            right = right,
            bottom = bottom,
            left = left,
        )
    }

    companion object {
        fun of(value: JSONObject): DocsSheetLook {
            val borders = value.obj("borders")
            return DocsSheetLook(
                DocsSheetStyle(
                    bold = value.set("bold"), italic = value.set("italic"), underline = value.set("underline"),
                    strike = value.set("strike"), fontColor = value.word("fontColor"),
                    background = value.word("background"), fontSize = value.size("fontSize"),
                    hAlign = value.word("hAlign"), vAlign = value.word("vAlign"), wrap = value.set("wrap"),
                    numberFormat = value.word("numberFormat"),
                ),
                edge(borders.obj("top")), edge(borders.obj("right")), edge(borders.obj("bottom")),
                edge(borders.obj("left")),
            )
        }

        private fun edge(value: JSONObject): NessieSheetEdge? {
            val name = value.word("style") ?: return null
            // The engine knows a few dashed kinds the grid draws as its dotted one.
            val style = NessieSheetEdge.Style.entries.firstOrNull { it.name.lowercase() == name }
                ?: if ("medium" in name) NessieSheetEdge.Style.Medium else NessieSheetEdge.Style.Dotted
            // Black is the engine's own word for an ordinary line, and it would not be seen on a dark screen.
            val color = value.word("color")?.let(DocsSheetInk::of)?.takeIf { !it.isBlack }
            return NessieSheetEdge(style, color?.color)
        }
    }
}

/** A colour a workbook holds. */
internal class DocsSheetInk private constructor(val color: Color) {
    val isLight: Boolean get() = 0.299 * color.red + 0.587 * color.green + 0.114 * color.blue > 0.55
    val isBlack: Boolean get() = color.red + color.green + color.blue == 0f

    companion object {
        fun of(hex: String): DocsSheetInk? =
            TicketColour.normalised(hex)?.let { DocsSheetInk(TicketColour.colour(it)) }
    }
}

/** One cell as the server calculated it. */
internal data class DocsSheetCell(
    /** What the grid shows, made once: the grid asks for it every time it draws. */
    val shown: NessieSheetValue,
    /** What is in it: a formula, or a number before its format. */
    val content: String,
    val look: DocsSheetLook,
) {
    val text: String get() = shown.text
}

/** A block of cells as it was read: only the ones that hold something, or look like something, are in it. */
internal class DocsSheetWindow private constructor(
    val headSeq: Int, val sheet: Int, val range: NessieSheetRange, val cells: Map<NessieSheetCell, DocsSheetCell>,
) {
    companion object {
        /** [fontSize] is the ordinary size of the sheet, against which the size of a cell is drawn. */
        fun of(value: JSONObject, fontSize: Double): DocsSheetWindow {
            val looks = value.rows("looks").map(DocsSheetLook::of)
            val drawn = looks.map { it.drawn(fontSize) }
            val cells = value.rows("cells").associate { item ->
                val text = item.text("value")
                val content = item.word("content") ?: text
                val place = item.optInt("look", -1)
                val kind = NessieSheetValue.Kind.entries.firstOrNull { it.name.lowercase() == item.text("type") }
                val shown = NessieSheetValue(
                    text, kind ?: NessieSheetValue.Kind.Text, content.takeIf { it.startsWith("=") },
                    drawn.getOrNull(place) ?: NessieSheetLook(),
                )
                NessieSheetCell(item.optInt("row"), item.optInt("column")) to
                    DocsSheetCell(shown, content, looks.getOrNull(place) ?: DocsSheetLook())
            }
            val range = docsSheetRange(value.obj("range")) ?: NessieSheetRange(NessieSheetCell(1, 1))
            return DocsSheetWindow(value.optInt("headSeq"), value.optInt("sheet"), range, cells)
        }
    }
}

/** Null when the server named no cells. */
internal fun docsSheetRange(value: JSONObject): NessieSheetRange? {
    val top = value.optInt("r0")
    val left = value.optInt("c0")
    if (minOf(top, left) < 1) return null
    return NessieSheetRange(top, left, value.optInt("r1"), value.optInt("c1"))
}

/** The addresses of one page's spreadsheet. */
internal class DocsSheetPath(pageId: String) {
    val base = "/api/v1/knowledge/pages/${segment(pageId)}/spreadsheet/"

    fun layout(sheet: Int?): String = docsQuery(base + "layout", "sheet" to sheet?.toString().orEmpty())

    fun window(sheet: Int, range: NessieSheetRange): String =
        docsQuery(base + "window", "sheet" to sheet.toString(), "a1" to range.name)

    fun values(sheet: Int, range: NessieSheetRange): String =
        docsQuery(base + "column-values", "sheet" to sheet.toString(), "a1" to range.name)

    fun filter(sheet: Int): String = base + "filters/$sheet"
}
