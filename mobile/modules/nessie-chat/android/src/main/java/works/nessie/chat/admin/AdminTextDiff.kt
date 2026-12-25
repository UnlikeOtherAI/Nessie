package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.NessieRichRun
import works.nessie.ui.NessieTextChange
import works.nessie.ui.NessieTextChangeKind
import works.nessie.ui.NessieTextDiff

/** A changed text line by line, in the letters a file is read in (`LineDiffView` on the web). */
@Composable
internal fun AdminTextDiff(session: PageSession, lines: List<JSONObject>) {
    val changes = lines.map { line ->
        val kind = when (line.text("kind")) {
            "removed" -> NessieTextChangeKind.Removed
            "added" -> NessieTextChangeKind.Added
            else -> NessieTextChangeKind.Same
        }
        NessieTextChange(kind, NessieRichRun(line.text("text") + "\n", code = true))
    }
    NessieTextDiff(changes, session.comparisonNames())
}
