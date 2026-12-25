package works.nessie.ui

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color

/** The line along one side of a cell. [color] left out draws it in the colour of the text. */
data class NessieSheetEdge(val style: Style = Style.Thin, val color: Color? = null) {
    enum class Style { Thin, Medium, Thick, Double, Dotted }
}

/** How a cell looks. What is left out follows the theme. */
@Immutable
data class NessieSheetLook(
    val bold: Boolean = false,
    val italic: Boolean = false,
    val underline: Boolean = false,
    val strike: Boolean = false,
    /** The size of the text against the ordinary size of the sheet. */
    val textScale: Float = 1f,
    val ink: Color? = null,
    val fill: Color? = null,
    /** Null puts words at the start, numbers at the end and answers of yes or no in the middle. */
    val side: Side? = null,
    val level: Level = Level.Bottom,
    val wraps: Boolean = false,
    val top: NessieSheetEdge? = null,
    val right: NessieSheetEdge? = null,
    val bottom: NessieSheetEdge? = null,
    val left: NessieSheetEdge? = null,
) {
    enum class Side { Leading, Center, Trailing }
    enum class Level { Top, Middle, Bottom }
}

/** What one cell shows. Empty cells need none, unless they have a look of their own. */
@Immutable
data class NessieSheetValue(
    val text: String,
    val kind: Kind = Kind.Text,
    /** The formula behind the value, for whoever hears the cell instead of seeing it. */
    val formula: String? = null,
    val look: NessieSheetLook = NessieSheetLook(),
    /** One of the results of a search, or a value that has just changed. */
    val isMarked: Boolean = false,
    /** Typed here and not confirmed yet. It is drawn lighter. */
    val isPending: Boolean = false,
    /** Whether a [Kind.Check] is ticked. */
    val isOn: Boolean = false,
) {
    /** `Choice` is one of a fixed set of words, drawn as a small label. `Check` is a box, ticked or not, whose text
     * is only spoken. `Link` leads somewhere. */
    enum class Kind { Text, Number, Boolean, Error, Choice, Check, Link }
}

/** Someone else in the same sheet: what they have selected and what they are typing. */
data class NessieSheetPerson(
    val id: String,
    val name: String,
    val color: Color,
    val range: NessieSheetRange,
    val draft: String? = null,
)

/** The words of the grid and of its formula line. The host gives them in the reader's language. */
data class NessieSheetLabels(
    /** Spoken for a cell with nothing in it. */
    val empty: String,
    val row: String,
    val column: String,
    val all: String,
    val formula: String,
    /** Placeholder and spoken name of the field that holds a cell's content. */
    val content: String,
    val confirm: String,
    val cancel: String,
    val extendUp: String,
    val extendDown: String,
    val extendLeft: String,
    val extendRight: String,
)
