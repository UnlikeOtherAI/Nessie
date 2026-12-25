package works.nessie.chat

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.sp

/** The session screen as a person reads it: colours, weight, italics and cursor movement applied,
 *  one monospace line per terminal row, wide screens scroll sideways. */
@Composable
internal fun DevTerminalView(ansi: String, modifier: Modifier = Modifier) {
    val lines = remember(ansi) { DevTerminal.render(ansi) }
    SelectionContainer {
        Column(modifier.horizontalScroll(rememberScrollState())) {
            for (line in lines) {
                Text(terminalLine(line), fontFamily = FontFamily.Monospace, fontSize = 13.sp,
                    maxLines = 1, overflow = TextOverflow.Clip)
            }
        }
    }
}

private fun terminalLine(line: DevTerminalLine): AnnotatedString = buildAnnotatedString {
    for (run in line.runs) {
        withStyle(SpanStyle(
            color = run.fg?.color ?: androidx.compose.ui.graphics.Color.Unspecified,
            background = run.bg?.color ?: androidx.compose.ui.graphics.Color.Unspecified,
            fontWeight = if (run.bold) FontWeight.Bold else null,
            fontStyle = if (run.italic) FontStyle.Italic else null,
            textDecoration = if (run.underline) androidx.compose.ui.text.style.TextDecoration.Underline else null,
        )) {
            append(run.text)
        }
    }
}
