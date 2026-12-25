package works.nessie.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle

enum class NessieTextChangeKind { Same, Removed, Added, Formatting }

/** One stretch of a text that was compared with another. */
data class NessieTextChange(val kind: NessieTextChangeKind, val run: NessieRichRun)

/** What the marks of a comparison are called, on screen and to a screen reader. */
data class NessieTextDiffNames(val removed: String, val added: String, val formatting: String = "") {
    internal fun of(kind: NessieTextChangeKind): String = when (kind) {
        NessieTextChangeKind.Same -> ""
        NessieTextChangeKind.Removed -> removed
        NessieTextChangeKind.Added -> added
        NessieTextChangeKind.Formatting -> formatting
    }
}

/**
 * What changed between two versions of a text, as one text. Removed words have a minus sign and are struck
 * through, added words have a plus sign and are underlined, and words that only look different have a wave. The
 * host compares the versions and passes everything in reading order, line breaks included.
 */
@Composable
fun NessieTextDiff(changes: List<NessieTextChange>, names: NessieTextDiffNames, modifier: Modifier = Modifier) {
    val palette = LocalNessiePalette.current
    val lines = remember(changes) { textDiffLines(changes) }
    val kinds = NessieTextChangeKind.entries.filter { kind ->
        kind != NessieTextChangeKind.Same && changes.any { it.kind == kind }
    }
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
        if (kinds.isNotEmpty()) {
            BasicText(
                buildAnnotatedString {
                    kinds.forEachIndexed { index, kind ->
                        if (index > 0) append("   ")
                        sign(kind, palette)
                        append("\u00A0" + names.of(kind))
                    }
                },
                Modifier.clearAndSetSemantics { },
                style = NessieTextRole.Caption.style.copy(color = palette.inkMuted),
            )
        }
        for (line in lines) {
            val spoken = line.spoken(names)
            SelectionContainer(Modifier.fillMaxWidth()) {
                BasicText(
                    line.styled(palette),
                    // A screen reader hears what happened to the words, not the signs.
                    if (spoken.isEmpty()) Modifier.clearAndSetSemantics { }
                    else Modifier.semantics { contentDescription = spoken },
                    style = NessieTextRole.Body.style.copy(color = palette.ink),
                )
            }
        }
    }
}

private fun NessieTextChangeKind.ink(palette: NessiePalette): Color = when (this) {
    NessieTextChangeKind.Removed -> palette.dangerText
    NessieTextChangeKind.Added -> palette.successText
    else -> palette.ink
}

private fun NessieTextChangeKind.tint(palette: NessiePalette): Color = when (this) {
    NessieTextChangeKind.Same -> Color.Unspecified
    NessieTextChangeKind.Removed -> palette.dangerSoft
    NessieTextChangeKind.Added -> palette.successSoft
    NessieTextChangeKind.Formatting -> palette.accentSoft
}

private fun AnnotatedString.Builder.sign(kind: NessieTextChangeKind, palette: NessiePalette) {
    val sign = when (kind) {
        NessieTextChangeKind.Removed -> "−"
        NessieTextChangeKind.Added -> "+"
        else -> "~"
    }
    withStyle(SpanStyle(kind.ink(palette), fontWeight = FontWeight.Bold, background = kind.tint(palette))) {
        append(sign)
    }
}

/** One line of a comparison: where signs stand, and what a screen reader says. */
internal data class TextDiffLine(val parts: List<Part>) {
    /** [isSigned] stands once before a changed passage, and again on each of its lines. */
    data class Part(val kind: NessieTextChangeKind, val run: NessieRichRun, val isSigned: Boolean)

    /** "Due on, Removed: Monday, Added: Tuesday". */
    fun spoken(names: NessieTextDiffNames): String {
        val phrases = mutableListOf<Pair<String, StringBuilder>>()
        var kind: NessieTextChangeKind? = null
        for (part in parts) {
            val words = if (part.run.text == LINE_BREAK) "" else part.run.text
            val isPause = part.kind == NessieTextChangeKind.Same && words.isBlank()
            if (kind != null && (isPause || part.kind == kind)) {
                phrases.last().second.append(words)
            } else {
                phrases += names.of(part.kind) to StringBuilder(words)
                kind = part.kind
            }
        }
        return phrases.map { (name, words) ->
            listOf(name, words.trim().toString()).filter { it.isNotEmpty() }.joinToString(": ")
        }.filter { it.isNotEmpty() }.joinToString(", ")
    }

    fun styled(palette: NessiePalette): AnnotatedString = buildAnnotatedString {
        for (part in parts) {
            if (part.isSigned) sign(part.kind, palette)
            val run = part.run.copy(
                underline = part.run.underline || part.kind == NessieTextChangeKind.Added,
                strike = part.run.strike || part.kind == NessieTextChangeKind.Removed,
            )
            val style = SpanStyle(
                color = part.kind.ink(palette),
                fontWeight = if (run.bold) FontWeight.Bold else null,
                fontStyle = if (run.italic) FontStyle.Italic else null,
                fontFamily = if (run.code) FontFamily.Monospace else null,
                background = part.kind.tint(palette),
                textDecoration = run.decoration(),
            )
            withStyle(style) { append(run.text) }
        }
    }

    companion object {
        /** Stands for a line break that was added or removed where no changed word beside it shows that. */
        const val LINE_BREAK = "↵"
    }
}

internal fun textDiffLines(changes: List<NessieTextChange>): List<TextDiffLine> {
    val lines = mutableListOf<TextDiffLine>()
    var parts = mutableListOf<TextDiffLine.Part>()
    var standing = NessieTextChangeKind.Same
    for (change in changes) {
        val kind = change.kind
        change.run.text.split('\n').forEachIndexed { index, text ->
            if (index > 0) {
                val isChanged = kind == NessieTextChangeKind.Removed || kind == NessieTextChangeKind.Added
                if (isChanged && parts.lastOrNull()?.kind != kind) {
                    parts += TextDiffLine.Part(kind, NessieRichRun(TextDiffLine.LINE_BREAK), true)
                }
                lines += TextDiffLine(parts)
                parts = mutableListOf()
                standing = NessieTextChangeKind.Same
            }
            if (text.isNotEmpty()) {
                val isSigned = kind != NessieTextChangeKind.Same && kind != standing
                parts += TextDiffLine.Part(kind, change.run.copy(text = text), isSigned)
                // Spaces between two changed words do not end the passage.
                if (kind != NessieTextChangeKind.Same || text.isNotBlank()) standing = kind
            }
        }
    }
    if (parts.isNotEmpty()) lines += TextDiffLine(parts)
    return lines
}
