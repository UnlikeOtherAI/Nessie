package works.nessie.ui

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Dp

/**
 * How a product's components are shaped, beside its colours. The defaults are Nessie's own; a product
 * with a design of its own passes another in its theme. Components read it; a screen never does.
 */
@Immutable
data class NessieLook(
    /**
     * Groups of rows lie on the page itself under a heading, with no card around them; fields and
     * second buttons are filled and have no border; a chosen chip is filled with ink; messages stand
     * in bubbles; and a person is one letter in their own colour.
     */
    val isOpen: Boolean = false,
    /** The corner of a card, a notice and a menu. */
    val cardRadius: Dp = NessieRadius.lg,
    /** The corner of a button and a field. */
    val controlRadius: Dp = NessieRadius.md,
    /** The corner of a sheet and a question. */
    val sheetRadius: Dp = NessieRadius.xl,
    /** The corner of a message's bubble. */
    val bubbleRadius: Dp = NessieRadius.xl,
    /** The gap between the page's edge and what stands on it. */
    val margin: Dp = NessieSpace.s16,
    /** The type roles this product sets differently. */
    val fonts: Map<NessieTextRole, TextStyle> = emptyMap(),
    /** Each person's own colour, by name. A name that is missing gets the tint made from it. */
    val people: Map<String, Color> = emptyMap(),
)

/** The look of the theme in force. */
internal val look: NessieLook
    @Composable @ReadOnlyComposable get() = LocalNessieTheme.current.look

/** The text style of a type role in the product in force, for a field or any text `NessieText` does not draw. */
@Composable
@ReadOnlyComposable
fun nessieTextStyle(role: NessieTextRole): TextStyle = look.fonts[role] ?: role.style

/** Insets a block of a screen to the page margin. Sections and rows do this themselves. */
@Composable
fun Modifier.nessiePageMargin(): Modifier = padding(horizontal = look.margin)
