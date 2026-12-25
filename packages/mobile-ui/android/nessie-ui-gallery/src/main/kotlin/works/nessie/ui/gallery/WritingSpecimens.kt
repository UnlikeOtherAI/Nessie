package works.nessie.ui.gallery

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.TextRange
import works.nessie.ui.NessieAnnotatedText
import works.nessie.ui.NessieFormatBar
import works.nessie.ui.NessieFormatItem
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieRichRun
import works.nessie.ui.NessieSelectionAction
import works.nessie.ui.NessieSpace
import works.nessie.ui.NessieStyledTextArea
import works.nessie.ui.NessieTextChange
import works.nessie.ui.NessieTextChangeKind
import works.nessie.ui.NessieTextDiff
import works.nessie.ui.NessieTextDiffNames
import works.nessie.ui.NessieTextMark

private val formattingExample = "The final version goes to Ana".mapIndexed { index, letter ->
    NessieRichRun(letter.toString(), bold = index in 4 until 9, italic = index in 26 until 29)
}

/** A text of single letters, each with its own style: enough of a document for the formatting buttons to work on. */
@Composable
internal fun FormattingSpecimen() {
    var letters by remember { mutableStateOf(formattingExample) }
    var selection by remember { mutableStateOf(TextRange(4, 13)) }
    val chosen = selection.min until selection.max

    fun item(
        label: String,
        icon: NessieIconName,
        has: (NessieRichRun) -> Boolean,
        set: (NessieRichRun, Boolean) -> NessieRichRun,
    ): NessieFormatItem {
        val isOn = !chosen.isEmpty() && chosen.all { has(letters[it]) }
        return NessieFormatItem(label, icon, isActive = isOn) {
            letters = letters.mapIndexed { index, letter -> if (index in chosen) set(letter, !isOn) else letter }
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
        NessieFormatBar(
            listOf(
                item("Bold", NessieIconName.Bold, { it.bold }) { letter, on -> letter.copy(bold = on) },
                item("Italic", NessieIconName.Italic, { it.italic }) { letter, on -> letter.copy(italic = on) },
                item("Strikethrough", NessieIconName.Strikethrough, { it.strike }) { letter, on ->
                    letter.copy(strike = on)
                },
                NessieFormatItem("Heading 2", title = "H2") {},
            ),
        )
        NessieStyledTextArea(
            letters,
            selection,
            { selection = it },
            { replaced, text ->
                val like = letters.getOrNull(replaced.min - 1) ?: NessieRichRun("")
                letters = letters.take(replaced.min) + text.map { like.copy(text = it.toString()) } +
                    letters.drop(replaced.max)
                selection = TextRange(replaced.min + text.length)
            },
            "Start writing…",
        )
    }
}

private val diffExample = listOf(
    NessieTextChange(NessieTextChangeKind.Same, NessieRichRun("Launch plan\n", bold = true)),
    NessieTextChange(NessieTextChangeKind.Same, NessieRichRun("The final version goes to Ana on ")),
    NessieTextChange(NessieTextChangeKind.Removed, NessieRichRun("Monday")),
    NessieTextChange(NessieTextChangeKind.Added, NessieRichRun("Tuesday")),
    NessieTextChange(NessieTextChangeKind.Same, NessieRichRun(", with the ")),
    NessieTextChange(NessieTextChangeKind.Formatting, NessieRichRun("signed", italic = true)),
    NessieTextChange(NessieTextChangeKind.Same, NessieRichRun(" contract.\n")),
    NessieTextChange(NessieTextChangeKind.Added, NessieRichRun("Tomas books the room.")),
)

@Composable
internal fun TextDiffSpecimen() {
    NessieTextDiff(diffExample, NessieTextDiffNames("Removed", "Added", "Formatting changed"))
}

@Composable
internal fun AnnotatedTextSpecimen() {
    NessieAnnotatedText(
        listOf(
            NessieRichRun("The rollout starts on Monday. Ana signs the contract, as "),
            NessieRichRun("the plan", target = "https://example.com"),
            NessieRichRun(" says."),
        ),
        listOf(
            NessieTextMark("open", TextRange(12, 28), "View note"),
            NessieTextMark("done", TextRange(34, 52), "View note", isQuiet = true),
        ),
        onOpen = {},
        onLink = {},
        selectionAction = NessieSelectionAction("Add note") {},
    )
}
