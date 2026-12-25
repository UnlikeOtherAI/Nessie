package works.nessie.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect

// The sums behind `NessieEmailCanvas`, kept apart from the views so they are tested on their own.

/** How much smaller the email is drawn to fit; never larger than it is sent. */
internal fun emailScale(available: Float, width: Float): Float =
    if (available > 0 && width > 0) minOf(1f, available / width) else 1f

internal data class EmailRowSpace(val top: Float, val bottom: Float, val side: Float)

/**
 * The space round each block of the card. A wide one meets its neighbours and the card's edges; any other keeps
 * the card's padding at the sides, the gap under the block before it, and the padding where a wide one follows.
 */
internal fun emailRowSpaces(wide: List<Boolean>, padding: Float, gap: Float): List<EmailRowSpace> =
    wide.mapIndexed { index, isWide ->
        val first = index == 0 || wide[index - 1]
        val last = index == wide.lastIndex || wide[index + 1]
        if (isWide) EmailRowSpace(0f, 0f, 0f)
        else EmailRowSpace(if (first) padding else gap, if (last) padding else 0f, padding)
    }

internal data class EmailCellSize(val width: NessieEmailCellWidth, val size: Float)

/** Each cell's width in a row `total` wide with `gap` between cells. `ideal` is what a hugging cell would like. */
internal fun emailCellWidths(cells: List<EmailCellSize>, ideal: List<Float>, total: Float, gap: Float): List<Float> {
    val own = cells.map {
        when (it.width) {
            NessieEmailCellWidth.Fixed -> it.size
            NessieEmailCellWidth.Share -> it.size * total
            else -> 0f
        }
    }
    var left = maxOf(0f, total - gap * maxOf(0, cells.size - 1) - own.sum())
    val widths = cells.mapIndexed { index, cell ->
        if (cell.width != NessieEmailCellWidth.Hug) return@mapIndexed own[index]
        minOf(ideal[index], left).also { left -= it }
    }
    val filling = cells.count { it.width == NessieEmailCellWidth.Fill }
    return widths.mapIndexed { index, width ->
        if (cells[index].width == NessieEmailCellWidth.Fill) left / filling else width
    }
}

/** A place on the canvas and the blocks in it, as they are laid out. */
internal data class EmailSlotFrame(
    val id: String,
    val refuses: List<String>,
    /** The blocks this place is inside of, so none of them can be dropped into itself. */
    val inside: List<String>,
    val frame: Rect,
    val blocks: List<Rect>,
)

/**
 * Where a dragged block would land: the innermost place under the finger that takes it, before the first block
 * whose middle is below the finger.
 */
internal fun emailDropPlace(
    point: Offset,
    block: String,
    type: String,
    slots: List<EmailSlotFrame>,
): NessieEmailPlace? {
    val open = slots.filter { type !in it.refuses && block !in it.inside }
    // The place nested deepest is the one a person points at; outside them all it is the email's own.
    val slot = open.filter { it.frame.contains(point) }.maxByOrNull { it.inside.size }
        ?: open.firstOrNull { it.id == NessieEmailPlace.ROOT } ?: return null
    return NessieEmailPlace(slot.id, slot.blocks.count { it.center.y < point.y })
}

/** The first words in it, so a screen reader tells blocks of one kind apart. */
internal val NessieEmailBlock.words: String
    get() {
        fun read(nodes: List<NessieEmailNode>): List<String> = nodes.flatMap { node ->
            when (node) {
                is NessieEmailNode.Text -> node.paragraphs.map { it.words }
                is NessieEmailNode.Button -> listOf(node.label)
                is NessieEmailNode.Picture -> listOf(node.alt)
                is NessieEmailNode.Box -> read(node.frame.nodes)
                is NessieEmailNode.Row -> node.cells.flatMap { read(it.frame.nodes) }
                is NessieEmailNode.Rule, is NessieEmailNode.Space, is NessieEmailNode.Slot -> emptyList()
            }
        }
        return read(nodes).map { it.trim().replace(spaces, " ") }.filter { it.isNotEmpty() }.joinToString(", ")
    }

private val spaces = Regex("\\s+")

internal val NessieEmailBlock.slots: List<NessieEmailNode.Slot>
    get() {
        fun find(nodes: List<NessieEmailNode>): List<NessieEmailNode.Slot> = nodes.flatMap { node ->
            when (node) {
                is NessieEmailNode.Slot -> listOf(node)
                is NessieEmailNode.Box -> find(node.frame.nodes)
                is NessieEmailNode.Row -> node.cells.flatMap { find(it.frame.nodes) }
                else -> emptyList()
            }
        }
        return find(nodes)
    }

/** Whether this block or one it holds has the id. */
internal fun NessieEmailBlock.holds(block: String?): Boolean =
    block != null && (id == block || slots.any { slot -> slot.blocks.any { it.holds(block) } })

/** Whether its words are typed where they are read. */
internal val NessieEmailBlock.isTyped: Boolean
    get() = nodes.any { node ->
        when (node) {
            is NessieEmailNode.Text -> node.edit != null
            is NessieEmailNode.Button -> node.edit != null
            else -> false
        }
    }

/** The width the whole email takes, its margins included. */
internal fun NessieEmailPage.reach(width: NessieEmailWidth): Float =
    if (width == NessieEmailWidth.Phone) phoneWidth else this.width + marginX * 4

/**
 * Words being typed, and those already told to the host. The host draws the email again a moment later, by when
 * more may have been typed: hearing its own words back changes nothing, any others replace what is here.
 */
internal data class EmailTyping(val words: String, val told: List<String> = emptyList()) {
    fun typed(next: String): EmailTyping = EmailTyping(next, told + next)

    fun heard(text: String): EmailTyping = when (text) {
        words -> EmailTyping(words)
        in told -> EmailTyping(words, told.drop(told.lastIndexOf(text) + 1))
        else -> EmailTyping(text)
    }
}
