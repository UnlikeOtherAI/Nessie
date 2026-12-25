package works.nessie.chat

import androidx.compose.ui.graphics.Color

/** One run of styled text on a terminal line. */
internal data class DevTerminalRun(
    val text: String = "",
    val bold: Boolean = false,
    val underline: Boolean = false,
    val italic: Boolean = false,
    val fg: DevTerminalColor? = null,
    val bg: DevTerminalColor? = null,
)

/** A terminal line as styled runs; trailing blank cells are already trimmed. */
internal data class DevTerminalLine(val runs: List<DevTerminalRun>) {
    val text: String get() = runs.joinToString("") { it.text }
}

/** The sixteen ANSI colours the terminal speaks. The terminal is an excluded specialist
 *  surface (docs/standards/mobile-design-system.md), so its palette is its own. */
internal enum class DevTerminalColor(val color: Color) {
    Black(Color(0xFF000000)), Red(Color(0xFFCC2626)), Green(Color(0xFF269926)), Yellow(Color(0xFFBF9900)),
    Blue(Color(0xFF3359D9)), Magenta(Color(0xFFB333B3)), Cyan(Color(0xFF0099A6)), White(Color(0xFFE6E6E6)),
    BrightBlack(Color(0xFF737373)), BrightRed(Color(0xFFFF4D4D)), BrightGreen(Color(0xFF4DD94D)),
    BrightYellow(Color(0xFFF2D933)), BrightBlue(Color(0xFF6699FF)), BrightMagenta(Color(0xFFE566F2)),
    BrightCyan(Color(0xFF4DE6F2)), BrightWhite(Color(0xFFFFFFFF));

    companion object {
        fun standard(code: Int, bright: Boolean): DevTerminalColor? {
            if (code !in 0..7) return null
            val values = entries
            return values[if (bright) 8 + code else code]
        }
    }
}

/** A small terminal emulator for the live session's `screen.ansi`: enough SGR styling and
 *  cursor movement for a coding agent's output to read the way it did in xterm, without a
 *  web view. Unknown sequences are skipped, never fatal. Mirrors DevTerminal.swift; the
 *  shared fixtures in mobile/test/dev-terminal exercise both. */
internal object DevTerminal {
    const val WIDTH = 80
    /// The grid forgets nothing a person may still want; older lines scroll away past this.
    const val MAX_LINES = 1000

    private data class Cell(val character: Char = ' ', val run: DevTerminalRun = DevTerminalRun())

    private data class Cursor(var x: Int = 0, var y: Int = 0)

    /// Renders the ANSI stream to styled lines, cursor movement applied.
    fun render(ansi: String): List<DevTerminalLine> {
        val blankRow = { Array(WIDTH) { Cell() } }
        val grid = mutableListOf(blankRow())
        var cursor = Cursor()
        var style = DevTerminalRun()
        var saved = Cursor()

        fun ensureLine(y: Int) {
            while (grid.size <= y) grid.add(blankRow())
        }
        fun scrollIfNeeded() {
            while (cursor.y >= MAX_LINES) {
                grid.removeAt(0)
                cursor.y -= 1
                saved.y = maxOf(0, saved.y - 1)
            }
            ensureLine(cursor.y)
        }
        fun put(character: Char) {
            scrollIfNeeded()
            grid[cursor.y][cursor.x] = Cell(character, style)
            cursor.x += 1
            if (cursor.x >= WIDTH) {
                cursor.x = 0
                cursor.y += 1
            }
        }
        fun eraseLine(mode: Int) {
            if (cursor.y >= grid.size) return
            when (mode) {
                1 -> for (x in 0..minOf(cursor.x, WIDTH - 1)) grid[cursor.y][x] = Cell()
                2 -> grid[cursor.y] = blankRow()
                else -> for (x in minOf(cursor.x, WIDTH - 1) until WIDTH) grid[cursor.y][x] = Cell()
            }
        }

        var index = 0
        while (index < ansi.length) {
            val character = ansi[index]
            if (character == '\u001B') {
                if (index + 1 >= ansi.length) break
                val code = ansi[index + 1]
                if (code == '[') {
                    // CSI: parameters, then an intermediate/final byte.
                    var end = index + 2
                    while (end < ansi.length) {
                        val value = ansi[end]
                        if (value == ';' || value.isDigit() || value == '?' || value == '!' || value == ' ') end += 1
                        else break
                    }
                    if (end >= ansi.length) break
                    val final = ansi[end]
                    var clean = ansi.substring(index + 2, end)
                    if (clean.startsWith("?") || clean.startsWith("!")) clean = clean.drop(1)
                    val params = clean.split(";").map { it.toIntOrNull() ?: 0 }
                    fun at(position: Int) = params.getOrNull(position)?.takeIf { it > 0 } ?: 0
                    when (final) {
                        'A' -> cursor.y = maxOf(0, cursor.y - (at(0).takeIf { it > 0 } ?: 1))
                        'B' -> {
                            cursor.y = minOf(MAX_LINES - 1, cursor.y + (at(0).takeIf { it > 0 } ?: 1))
                            ensureLine(cursor.y)
                        }
                        'C' -> cursor.x = minOf(WIDTH - 1, cursor.x + (at(0).takeIf { it > 0 } ?: 1))
                        'D' -> cursor.x = maxOf(0, cursor.x - (at(0).takeIf { it > 0 } ?: 1))
                        'E' -> {
                            cursor.y = minOf(MAX_LINES - 1, cursor.y + (at(0).takeIf { it > 0 } ?: 1))
                            cursor.x = 0
                            ensureLine(cursor.y)
                        }
                        'F' -> {
                            cursor.y = maxOf(0, cursor.y - (at(0).takeIf { it > 0 } ?: 1))
                            cursor.x = 0
                        }
                        'G' -> cursor.x = minOf(WIDTH - 1, maxOf(0, (at(0).takeIf { it > 0 } ?: 1) - 1))
                        'H', 'f' -> {
                            cursor.y = maxOf(0, (at(0).takeIf { it > 0 } ?: 1) - 1)
                            cursor.x = minOf(WIDTH - 1, maxOf(0, (at(1).takeIf { it > 0 } ?: 1) - 1))
                            ensureLine(cursor.y)
                        }
                        'd' -> {
                            cursor.y = maxOf(0, (at(0).takeIf { it > 0 } ?: 1) - 1)
                            ensureLine(cursor.y)
                        }
                        'J' -> when (at(0)) {
                            2 -> {
                                grid.clear()
                                grid.add(blankRow())
                                cursor.x = 0
                                cursor.y = 0
                            }
                            1 -> for (y in 0..minOf(cursor.y, grid.size - 1)) {
                                val last = if (y == cursor.y) cursor.x else WIDTH - 1
                                for (x in 0..last) grid[y][x] = Cell()
                            }
                            else -> for (y in cursor.y until grid.size) {
                                val start = if (y == cursor.y) cursor.x else 0
                                for (x in start until WIDTH) grid[y][x] = Cell()
                            }
                        }
                        'K' -> eraseLine(at(0))
                        'm' -> {
                            val count = maxOf(params.size, 1)
                            for (position in 0 until count) {
                                val value = params.getOrElse(position) { 0 }
                                when (value) {
                                    0 -> style = DevTerminalRun()
                                    1 -> style = style.copy(bold = true)
                                    3 -> style = style.copy(italic = true)
                                    4 -> style = style.copy(underline = true)
                                    22 -> style = style.copy(bold = false)
                                    23 -> style = style.copy(italic = false)
                                    24 -> style = style.copy(underline = false)
                                    in 30..37 -> style = style.copy(fg = DevTerminalColor.standard(value - 30, false))
                                    39 -> style = style.copy(fg = null)
                                    in 40..47 -> style = style.copy(bg = DevTerminalColor.standard(value - 40, false))
                                    49 -> style = style.copy(bg = null)
                                    in 90..97 -> style = style.copy(fg = DevTerminalColor.standard(value - 90, true))
                                    in 100..107 -> style = style.copy(bg = DevTerminalColor.standard(value - 100, true))
                                }
                            }
                        }
                    }
                    index = end + 1
                    continue
                } else if (code == ']') {
                    // OSC: title and such, ended by BEL or ST; nothing of it draws.
                    var end = index + 1
                    while (end < ansi.length) {
                        if (ansi[end] == '') break
                        if (ansi[end] == '\u001B' && end + 1 < ansi.length && ansi[end + 1] == '\\') break
                        end += 1
                    }
                    index = if (end < ansi.length) end + 1 else ansi.length
                    continue
                } else {
                    when (code) {
                        '7' -> saved = cursor.copy()
                        '8' -> {
                            cursor = saved.copy()
                            scrollIfNeeded()
                        }
                        'c' -> {
                            grid.clear()
                            grid.add(blankRow())
                            cursor.x = 0
                            cursor.y = 0
                            style = DevTerminalRun()
                        }
                        'M' -> cursor.y = maxOf(0, cursor.y - 1)
                    }
                    index += 2
                    continue
                }
            }
            when (character) {
                '\r' -> cursor.x = 0
                '\n' -> {
                    cursor.x = 0
                    cursor.y += 1
                    scrollIfNeeded()
                }
                '\t' -> {
                    val target = minOf(WIDTH - 1, (cursor.x / 8 + 1) * 8)
                    while (cursor.x < target) put(' ')
                }
                '' -> cursor.x = maxOf(0, cursor.x - 1)
                '' -> Unit
                else -> if (character != '\n') put(character)
            }
            index += 1
        }

        val lines = mutableListOf<DevTerminalLine>()
        for (row in grid) {
            val runs = mutableListOf<DevTerminalRun>()
            var last: DevTerminalRun? = null
            var lastIndex = row.size - 1
            while (lastIndex >= 0 && row[lastIndex].character == ' ') lastIndex -= 1
            for (cell in row.slice(0..lastIndex)) {
                if (last == cell.run) {
                    runs[runs.size - 1] = runs.last().copy(text = runs.last().text + cell.character)
                } else {
                    runs.add(cell.run.copy(text = cell.character.toString()))
                }
                last = cell.run
            }
            lines.add(DevTerminalLine(runs))
        }
        while (lines.isNotEmpty() && lines.last().text.isEmpty()) lines.removeAt(lines.size - 1)
        return lines
    }
}
