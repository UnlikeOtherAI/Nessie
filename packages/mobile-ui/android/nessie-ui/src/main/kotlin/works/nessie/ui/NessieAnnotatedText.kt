package works.nessie.ui

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextDecoration

/**
 * A passage of a text that something hangs on, such as a note. [range] counts characters of the runs' text, [label]
 * says what opens: "View note". [isQuiet] is for a mark that needs nothing any more.
 */
data class NessieTextMark(val id: String, val range: TextRange, val label: String, val isQuiet: Boolean = false)

/** What a person can do with the words they selected. */
class NessieSelectionAction(val title: String, val onClick: (TextRange) -> Unit)

/**
 * A line of running text to read, with passages marked in it. A tap on a mark opens it and a tap on a link follows
 * the link. While words are selected, [selectionAction] and the marks they touch stand under the text. A screen
 * reader finds the marks, the links and the action, for the whole line, among the actions of the text.
 */
@Composable
fun NessieAnnotatedText(
    runs: List<NessieRichRun>,
    marks: List<NessieTextMark>,
    onOpen: (String) -> Unit,
    onLink: (String) -> Unit,
    modifier: Modifier = Modifier,
    role: NessieTextRole = NessieTextRole.Body,
    isHeading: Boolean = false,
    selectionAction: NessieSelectionAction? = null,
) {
    val palette = LocalNessiePalette.current
    val words = remember(runs) { runs.words }
    val styled = remember(runs, marks, palette) { runs.styled(palette).marked(marks, palette) }
    var selection by remember(words) { mutableStateOf(TextRange.Zero) }
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    val open by rememberUpdatedState(onOpen)
    val follow by rememberUpdatedState(onLink)
    val find: (Offset) -> TextTarget? = { position ->
        layout?.characterAt(position)?.let { textTarget(it, runs, marks) }
    }
    val hit by rememberUpdatedState(find)
    val actions = buildList {
        for (mark in marks) {
            val passage = mark.range.within(words)
            if (!passage.collapsed) {
                val name = mark.label + ": " + words.substring(passage.min, passage.max)
                add(CustomAccessibilityAction(name) { open(mark.id); true })
            }
        }
        for (run in runs) {
            val address = run.target ?: continue
            add(CustomAccessibilityAction(run.text) { follow(address); true })
        }
        if (selectionAction != null && words.isNotEmpty()) {
            add(
                CustomAccessibilityAction(selectionAction.title) {
                    selectionAction.onClick(TextRange(0, words.length))
                    true
                },
            )
        }
    }
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
        BasicTextField(
            value = TextFieldValue(words, selection),
            onValueChange = { selection = it.selection },
            modifier = Modifier
                .fillMaxWidth()
                // The field takes every tap for its caret, so what a tap opens is found before it sees the tap.
                .pointerInput(Unit) {
                    awaitEachGesture {
                        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                        val target = hit(down.position) ?: return@awaitEachGesture
                        val up = withTimeoutOrNull(viewConfiguration.longPressTimeoutMillis) {
                            waitForUpOrCancellation(PointerEventPass.Initial)
                        } ?: return@awaitEachGesture
                        up.consume()
                        if (target.isMark) open(target.id) else follow(target.id)
                    }
                }
                .clearAndSetSemantics {
                    text = AnnotatedString(words)
                    if (isHeading) heading()
                    customActions = actions
                },
            readOnly = true,
            textStyle = role.style.copy(color = palette.ink),
            onTextLayout = { layout = it },
            visualTransformation = VisualTransformation {
                TransformedText(if (it.text == styled.text) styled else it, OffsetMapping.Identity)
            },
        )
        if (selection.within(words).let { words.substring(it.min, it.max) }.isNotBlank()) {
            val touched = marks.filter { it.range.min < selection.max && it.range.max > selection.min }
            if (selectionAction != null || touched.isNotEmpty()) {
                NessieButtonRow {
                    if (selectionAction != null) {
                        NessieButton(
                            selectionAction.title,
                            {
                                val chosen = TextRange(selection.min, selection.max)
                                selection = TextRange(selection.max)
                                selectionAction.onClick(chosen)
                            },
                            size = NessieButtonSize.Compact,
                        )
                    }
                    for (mark in touched) {
                        NessieButton(mark.label, { onOpen(mark.id) }, size = NessieButtonSize.Compact)
                    }
                }
            }
        }
    }
}

/** What a tap opens: a link by its address, or a mark. A link inside a mark still leads where it leads. */
internal data class TextTarget(val id: String, val isMark: Boolean)

internal fun textTarget(offset: Int, runs: List<NessieRichRun>, marks: List<NessieTextMark>): TextTarget? {
    var end = 0
    val run = runs.firstOrNull { run ->
        end += run.text.length
        offset < end
    }
    val address = run?.target
    if (address != null) return TextTarget(address, isMark = false)
    // The mark drawn last is the one that is seen.
    val mark = marks.lastOrNull { offset >= it.range.min && offset < it.range.max }
    return mark?.let { TextTarget(it.id, isMark = true) }
}

/** The character under a finger. Null beside the end of a line and under the last one. */
private fun TextLayoutResult.characterAt(position: Offset): Int? {
    if (position.y < 0 || position.y > size.height) return null
    val line = getLineForVerticalPosition(position.y)
    if (position.x < getLineLeft(line) || position.x > getLineRight(line)) return null
    val nearest = getOffsetForPosition(position)
    // The nearest gap between two characters can lie on either side of the one that was touched.
    return listOf(nearest - 1, nearest).firstOrNull {
        it in layoutInput.text.indices && position in getBoundingBox(it)
    }
}

private fun AnnotatedString.marked(marks: List<NessieTextMark>, palette: NessiePalette): AnnotatedString =
    AnnotatedString.Builder(this).apply {
        for (mark in marks) {
            val passage = mark.range.within(this@marked.text)
            if (passage.collapsed) continue
            val style = SpanStyle(
                background = if (mark.isQuiet) palette.surfacePressed else palette.accentSoft,
                textDecoration = TextDecoration.Underline,
            )
            addStyle(style, passage.min, passage.max)
        }
    }.toAnnotatedString()
