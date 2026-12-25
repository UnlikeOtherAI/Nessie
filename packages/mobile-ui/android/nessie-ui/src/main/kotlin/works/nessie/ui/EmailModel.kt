package works.nessie.ui

import androidx.compose.runtime.Immutable

/**
 * An email as the canvas draws it: words, pictures, boxes and rows, every colour (CSS) and size (the email's own
 * pixels) already decided by the host. `nessieEmailPage` reads one from JSON with these names.
 */
@Immutable
data class NessieEmailPage(
    val background: String,
    val blocks: List<NessieEmailBlock>,
    val bodyFont: NessieEmailFont,
    val cardColor: String,
    val cardPadding: Float,
    val cardPaddingPhone: Float,
    val cardRadius: Float,
    /** The words under the card, which nobody edits here. */
    val footer: NessieEmailNode.Text,
    val footerPaddingX: Float,
    /** The space between one block and the next. */
    val gap: Float,
    val headingFont: NessieEmailFont,
    val marginX: Float,
    val marginY: Float,
    val phoneWidth: Float,
    val width: Float,
) {
    /** The name of every picture it draws, each once and in order: what the host fetches for it. */
    val sources: List<String> get() = blocks.flatMap { it.sources() }.distinct()
}

private fun NessieEmailBlock.sources(): List<String> = nodes.flatMap { it.sources() }

private fun NessieEmailNode.sources(): List<String> = when (this) {
    is NessieEmailNode.Picture -> listOfNotNull(source)
    is NessieEmailNode.Box -> frame.sources()
    is NessieEmailNode.Row -> cells.flatMap { it.frame.sources() }
    is NessieEmailNode.Slot -> blocks.flatMap { it.sources() }
    is NessieEmailNode.Text, is NessieEmailNode.Button -> emptyList()
    is NessieEmailNode.Rule, is NessieEmailNode.Space -> emptyList()
}

private fun NessieEmailFrame.sources(): List<String> =
    listOfNotNull(background?.source) + nodes.flatMap { it.sources() }

/** A family, and the kind of face that stands in where the device does not have it. */
@Immutable
data class NessieEmailFont(val family: String, val category: String)

/** One thing a person can select. `isWide` reaches from edge to edge; no nodes means it takes no room when sent. */
@Immutable
data class NessieEmailBlock(
    val id: String,
    val type: String,
    val isWide: Boolean = false,
    val nodes: List<NessieEmailNode>,
)

enum class NessieEmailAlign { Left, Center, Right }

enum class NessieEmailValign { Top, Middle, Bottom }

enum class NessieEmailFace { Body, Heading, Serif, Mono }

/** How a cell takes its width: a share of the row, its own size, what is left, or what it holds. */
enum class NessieEmailCellWidth { Share, Fixed, Fill, Hug }

/** What a row does on a phone: one under another, side by side as it was, or two across. */
enum class NessieEmailRowPhone { Stack, Keep, Pair }

@Immutable
sealed interface NessieEmailNode {
    data class Text(
        val align: NessieEmailAlign,
        val color: String,
        val edit: NessieEmailEdit?,
        val face: NessieEmailFace,
        val letterSpacing: Float,
        val lineHeight: Float,
        val paragraphs: List<NessieEmailParagraph>,
        val phoneSize: Float?,
        val size: Float,
        val uppercase: Boolean,
        val weight: Int,
    ) : NessieEmailNode

    /** `source` is the host's name for a picture; null is a place still waiting for one. */
    data class Picture(
        val align: NessieEmailAlign,
        val alt: String,
        val height: Float?,
        val maxWidth: Float?,
        val radius: Float,
        val ratio: Float?,
        val share: Float,
        val source: String?,
        val square: Float?,
    ) : NessieEmailNode

    data class Button(
        val align: NessieEmailAlign,
        val background: String?,
        val border: String?,
        val color: String,
        val edit: NessieEmailEdit?,
        val full: Boolean,
        val label: String,
        val paddingX: Float,
        val paddingY: Float,
        val radius: Float,
        val size: Float,
    ) : NessieEmailNode

    data class Rule(
        val align: NessieEmailAlign,
        val color: String,
        val length: Float?,
        val share: Float,
        val thickness: Float,
    ) : NessieEmailNode

    data class Space(val height: Float) : NessieEmailNode

    /** `hug` is as wide as what it holds; `width` a fixed one. */
    data class Box(
        val align: NessieEmailAlign,
        val frame: NessieEmailFrame,
        val hug: Boolean,
        val width: Float?,
    ) : NessieEmailNode

    data class Row(
        val align: NessieEmailAlign,
        val cells: List<NessieEmailCell>,
        val flip: Boolean,
        val gapShare: Float,
        val hug: Boolean,
        val phone: NessieEmailRowPhone,
        val stackGap: Float,
    ) : NessieEmailNode

    /** A place that holds blocks of its own; `refuses` names the types that may not go there. */
    data class Slot(val blocks: List<NessieEmailBlock>, val id: String, val refuses: List<String>) : NessieEmailNode
}

/** Words typed over in place: which of the block's fields they are, the most it takes, and whether it is rich text. */
@Immutable
data class NessieEmailEdit(val field: String, val limit: Int, val rich: Boolean)

@Immutable
data class NessieEmailRun(
    val text: String,
    val color: String? = null,
    val face: NessieEmailFace? = null,
    val italic: Boolean = false,
    val size: Float? = null,
    val strike: Boolean = false,
    val underline: Boolean = false,
    val weight: Int? = null,
)

@Immutable
data class NessieEmailParagraph(
    val runs: List<NessieEmailRun>,
    val align: NessieEmailAlign? = null,
    val before: Float = 0f,
    val indent: Float = 0f,
    val marker: String? = null,
    val quote: Boolean = false,
) {
    /** Its words with no marks: what a field types over and a screen reader says. */
    val words: String get() = runs.joinToString("") { it.text }
}

@Immutable
data class NessieEmailBackground(val source: String?, val veil: String, val veilOpacity: Float)

@Immutable
data class NessieEmailBorder(val color: String, val dashed: Boolean, val width: Float)

@Immutable
data class NessieEmailEdges(val top: Float, val right: Float, val bottom: Float, val left: Float)

/** A surface around what it holds. `minHeight` counts its padding. */
@Immutable
data class NessieEmailFrame(
    val background: NessieEmailBackground?,
    val border: NessieEmailBorder?,
    val fill: String?,
    val minHeight: Float,
    val nodes: List<NessieEmailNode>,
    val padding: NessieEmailEdges,
    val phonePadding: NessieEmailEdges?,
    val radius: Float,
    val valign: NessieEmailValign,
)

@Immutable
data class NessieEmailCell(val frame: NessieEmailFrame, val size: Float, val width: NessieEmailCellWidth)

/** Where a block goes: the place it is held in and how many blocks of it stay before. */
@Immutable
data class NessieEmailPlace(val slot: String, val index: Int) {
    companion object {
        /** The email itself, around every other place. */
        const val ROOT = "root"
    }
}
