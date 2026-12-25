package works.nessie.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue

/** What the canvas says while an email is edited, in the reader's language. `name` is what a type is called. */
@Immutable
class NessieEmailLabels(
    val add: String,
    val addAbove: String,
    val addBelow: String,
    val empty: String,
    val name: (String) -> String,
)

/** Something a person can do to a block without dragging it: a screen reader offers these on the block. */
@Immutable
class NessieEmailAction(val label: String, val run: () -> Unit)

/**
 * Makes the canvas editable. The host owns the document: the canvas reports what a person did and draws what the
 * host makes of it.
 *
 * `onMove` counts its place in the email as it is now, the moved block still in it; `onType` gives the block, the
 * field and the words. `richText` is the host's own field for a block, drawn where its words are; without it they
 * are not typed in place.
 */
@Immutable
class NessieEmailEditor(
    val selection: String?,
    val labels: NessieEmailLabels,
    val onSelect: (String?) -> Unit,
    val onAdd: (NessieEmailPlace) -> Unit,
    val onMove: (String, NessieEmailPlace) -> Unit,
    val onType: (String, String, String) -> Unit,
    val actions: (String) -> List<NessieEmailAction> = { emptyList() },
    val richText: (@Composable (String) -> Unit)? = null,
)

/** The block being drawn, and what a screen reader calls it. */
@Immutable
internal data class EmailBlockRef(val id: String = "", val name: String = "")

/** What a drag is doing: the block picked up and where it would land. */
@Immutable
internal data class EmailMarks(val dragging: String? = null, val place: NessieEmailPlace? = null)

internal val LocalEmailEditing = compositionLocalOf<NessieEmailEditor?> { null }
internal val LocalEmailBlock = compositionLocalOf { EmailBlockRef() }
internal val LocalEmailMarks = compositionLocalOf { EmailMarks() }

/** The blocks around the one being drawn. */
internal val LocalEmailInside = compositionLocalOf<List<String>> { emptyList() }
internal val LocalEmailFrames = compositionLocalOf { EmailFrames() }

/** Where the blocks and the places that hold them are, read only while a block is dragged. */
internal class EmailFrames {
    class Block(val block: NessieEmailBlock, val place: NessieEmailPlace, val depth: Int, val at: LayoutCoordinates)
    class Slot(val refuses: List<String>, val inside: List<String>, val at: LayoutCoordinates)

    var canvas: LayoutCoordinates? = null
    val blocks = mutableMapOf<String, Block>()
    val slots = mutableMapOf<String, Slot>()

    private fun frame(at: LayoutCoordinates): Rect? {
        val canvas = canvas?.takeIf { it.isAttached } ?: return null
        return if (at.isAttached) canvas.localBoundingBoxOf(at, clipBounds = false) else null
    }

    /** The innermost block under a point of the canvas. */
    fun blockAt(point: Offset): NessieEmailBlock? =
        blocks.values.filter { frame(it.at)?.contains(point) == true }.maxByOrNull { it.depth }?.block

    fun laidOut(): List<EmailSlotFrame> = slots.mapNotNull { (id, slot) ->
        val frame = frame(slot.at) ?: return@mapNotNull null
        val held = blocks.values.filter { it.place.slot == id }.sortedBy { it.place.index }.mapNotNull { frame(it.at) }
        EmailSlotFrame(id, slot.refuses, slot.inside, frame, held)
    }
}

/**
 * Words typed where they are read. The field keeps what is typed; the document's words replace it only when they
 * change from elsewhere, so a redraw never moves the cursor.
 */
@Composable
internal fun EmailField(
    text: String,
    edit: NessieEmailEdit,
    block: EmailBlockRef,
    editing: NessieEmailEditor,
    style: TextStyle,
    hugging: Boolean = false,
) {
    val focus = LocalFocusManager.current
    var typing by remember(block.id) { mutableStateOf(EmailTyping(text)) }
    var field by remember(block.id) { mutableStateOf(TextFieldValue(text, TextRange(text.length))) }
    LaunchedEffect(text) {
        typing = typing.heard(text)
        if (typing.words != field.text) field = TextFieldValue(typing.words, TextRange(typing.words.length))
    }
    fun type(next: TextFieldValue) {
        // Return ends a heading or a button's words; neither holds a second line.
        val ended = '\n' in next.text
        val words = next.text.removeSuffix("\n").replace('\n', ' ').take(edit.limit)
        val cursor = TextRange(minOf(next.selection.end, words.length))
        field = if (words == next.text) next else TextFieldValue(words, cursor)
        if (ended) focus.clearFocus()
        if (words == typing.words) return
        typing = typing.typed(words)
        editing.onType(block.id, edit.field, words)
    }
    Box(if (hugging) Modifier else Modifier.fillMaxWidth()) {
        // The words themselves give a button its width, so it is as wide while it is typed in as when it is sent.
        if (hugging) BasicText(field.text.ifEmpty { " " }, Modifier.alpha(0f).clearAndSetSemantics {}, style)
        BasicTextField(
            value = field,
            onValueChange = ::type,
            modifier = (if (hugging) Modifier.matchParentSize() else Modifier.fillMaxWidth())
                .semantics { contentDescription = block.name },
            textStyle = style,
            keyboardOptions = KeyboardOptions(
                capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done,
            ),
            keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
            cursorBrush = SolidColor(LocalNessiePalette.current.accent),
        )
    }
}
