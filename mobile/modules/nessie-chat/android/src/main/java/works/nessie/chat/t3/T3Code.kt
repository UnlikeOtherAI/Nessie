package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** A block of code with T3's colours, in a hairline frame that scrolls sideways. */
@Composable
internal fun T3Code(language: String, text: String) {
    val dark = LocalT3Dark.current
    val words = remember(language, text, dark) { t3Highlight(text.ifEmpty { " " }, language, dark) }
    val shape = RoundedCornerShape(8.dp)
    Box(Modifier.padding(vertical = 4.dp).fillMaxWidth().clip(shape).background(T3Ink.Code.color)
        .border(0.5.dp, T3Ink.Border.color, shape).horizontalScroll(rememberScrollState()).padding(12.dp)) {
        SelectionContainer {
            BasicText(words, softWrap = false,
                style = t3Style(14.4.sp, 21.sp, mono = true).copy(color = T3Ink.Foreground.color))
        }
    }
}

private val keywords = listOf(
    "as", "async", "await", "break", "case", "catch", "class", "const", "continue", "def", "default", "do", "elif",
    "else", "enum", "export", "extends", "false", "final", "finally", "fn", "for", "from", "func", "function", "guard",
    "if", "impl", "import", "in", "interface", "is", "let", "match", "mut", "new", "nil", "none", "null", "package",
    "private", "protocol", "public", "return", "self", "static", "struct", "super", "switch", "this", "throw",
    "throws", "true", "try", "type", "undefined", "use", "val", "var", "void", "where", "while", "with", "yield",
)
private val plainText = setOf("", "text", "txt", "plain", "plaintext", "log", "output", "diff")
private val hashComments = setOf(
    "bash", "sh", "zsh", "shell", "console", "python", "py", "ruby", "rb", "yaml", "yml", "toml", "dockerfile")

private val tokens = Regex(
    """(//[^\n]*|/\*[\s\S]*?\*/)|(#[^\n]*)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)""" +
        """|\b(\d[\d_.]*)\b|\b(""" + keywords.joinToString("|") + """)\b|\b([A-Za-z_]\w*)(?=\()""")

private val dayColours = listOf(0xff6e7781, 0xff6e7781, 0xff0a3069, 0xff0550ae, 0xffcf222e, 0xff8250df).map(::Color)
private val nightColours = listOf(0xff8b949e, 0xff8b949e, 0xffa5d6ff, 0xff79c0ff, 0xffff7b72, 0xffd2a8ff).map(::Color)

/** Colours what most languages share: comments, quoted text, numbers and the common keywords. */
internal fun t3Highlight(text: String, language: String, dark: Boolean): AnnotatedString {
    val name = language.lowercase()
    if (name in plainText || text.length >= 20_000) return AnnotatedString(text)
    val colours = if (dark) nightColours else dayColours
    return buildAnnotatedString {
        append(text)
        for (match in tokens.findAll(text)) {
            val group = (1..6).firstOrNull { match.groups[it] != null } ?: continue
            if (group == 2 && name !in hashComments) continue
            addStyle(SpanStyle(colours[group - 1]), match.range.first, match.range.last + 1)
        }
    }
}
