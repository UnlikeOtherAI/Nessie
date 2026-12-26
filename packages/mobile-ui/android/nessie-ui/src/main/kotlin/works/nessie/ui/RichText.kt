package works.nessie.ui

import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle

data class NessieRichRun(
    val text: String,
    val bold: Boolean = false,
    val italic: Boolean = false,
    val code: Boolean = false,
    val strike: Boolean = false,
    val target: String? = null,
    val underline: Boolean = false,
    /** Lifts a name out of its sentence, such as somebody who is mentioned. */
    val isHighlighted: Boolean = false,
)

/** The caller supplies validated destinations and handles navigation. */
@Composable
fun NessieRichText(
    runs: List<NessieRichRun>,
    modifier: Modifier = Modifier,
    role: NessieTextRole = NessieTextRole.Body,
    isHeading: Boolean = false,
    selectable: Boolean = false,
    alignment: androidx.compose.ui.text.style.TextAlign? = null,
    onLink: (String) -> Unit,
) {
    val palette = LocalNessiePalette.current
    val openLink by rememberUpdatedState(onLink)
    val text = remember(runs, palette) {
        buildAnnotatedString {
            val styles = TextLinkStyles(style = SpanStyle(
                color = palette.link,
                textDecoration = TextDecoration.Underline,
            ))
            for (run in runs) {
                val start = length
                withStyle(SpanStyle(
                    color = if (run.isHighlighted) palette.link else Color.Unspecified,
                    background = if (run.isHighlighted) palette.accentSoft else Color.Unspecified,
                    fontWeight = if (run.bold) FontWeight.Bold else null,
                    fontStyle = if (run.italic) FontStyle.Italic else null,
                    fontFamily = if (run.code) FontFamily.Monospace else null,
                    textDecoration = run.decoration(),
                )) { append(run.text) }
                val target = run.target
                if (target != null && length > start) {
                    addLink(LinkAnnotation.Clickable(target, styles) { openLink(target) }, start, length)
                }
            }
        }
    }
    val semantics = modifier.nessieMargin().let { if (isHeading) it.semantics { heading() } else it }
    val style = nessieTextStyle(role).copy(color = palette.ink, textAlign = alignment ?: role.style.textAlign)
    if (selectable && !LocalNessieInBubble.current) {
        SelectionContainer(semantics) { BasicText(text, style = style) }
    } else {
        BasicText(text, semantics, style = style)
    }
}

internal fun NessieRichRun.decoration(): TextDecoration? = when {
    underline && strike -> TextDecoration.combine(listOf(TextDecoration.Underline, TextDecoration.LineThrough))
    underline -> TextDecoration.Underline
    strike -> TextDecoration.LineThrough
    else -> null
}
