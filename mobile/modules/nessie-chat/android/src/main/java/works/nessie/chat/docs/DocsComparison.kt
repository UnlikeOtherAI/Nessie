package works.nessie.chat

import androidx.compose.runtime.Composable
import works.nessie.ui.NessieRichRun
import works.nessie.ui.NessieTextChange
import works.nessie.ui.NessieTextChangeKind
import works.nessie.ui.NessieTextDiff
import works.nessie.ui.NessieTextDiffNames

/** Two texts as one: the words only the older one has, the words only the newer one has, and everything between. */
@Composable
internal fun DocsComparison(session: PageSession, changes: List<DocsChange>) {
    NessieTextDiff(changes.map { it.shown() }, session.comparisonNames())
}

internal fun PageSession.comparisonNames() = NessieTextDiffNames(
    removed = docs("versions.removed"), added = docs("versions.added"), formatting = docs("versions.formatting"),
)

private fun DocsChange.shown(): NessieTextChange {
    val has = marks.split('|').toSet()
    val run = NessieRichRun(
        text, bold = "bold" in has || "heading-" in marks, italic = "italic" in has, code = "code" in has,
        strike = "strike" in has, underline = "underline" in has,
    )
    val shown = when (kind) {
        DocsChange.Kind.Same -> NessieTextChangeKind.Same
        DocsChange.Kind.Removed -> NessieTextChangeKind.Removed
        DocsChange.Kind.Added -> NessieTextChangeKind.Added
        DocsChange.Kind.Formatting -> NessieTextChangeKind.Formatting
    }
    return NessieTextChange(shown, run)
}
