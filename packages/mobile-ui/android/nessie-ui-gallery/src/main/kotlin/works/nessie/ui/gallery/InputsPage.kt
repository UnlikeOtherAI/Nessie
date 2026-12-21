package works.nessie.ui.gallery

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import works.nessie.ui.NessieDateField
import works.nessie.ui.NessieDateMode
import works.nessie.ui.NessieFormField
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieOption
import works.nessie.ui.NessieRichTextCommand
import works.nessie.ui.NessieRichTextEditor
import works.nessie.ui.NessieRichTextLabels
import works.nessie.ui.NessieSearchField
import works.nessie.ui.NessieSegmentedControl
import works.nessie.ui.NessieSelect
import works.nessie.ui.NessieStepper
import works.nessie.ui.NessieTab
import works.nessie.ui.NessieTabStrip
import works.nessie.ui.NessieTextArea
import works.nessie.ui.NessieTextField
import java.util.Date

/** A fixed moment, so the date fields read the same in every picture. */
internal const val EXAMPLE_DATE_MILLIS = 1_797_000_000_000L

private val priorities = listOf(
    NessieOption("low", "Low"),
    NessieOption("normal", "Normal"),
    NessieOption("high", "High"),
)

internal val richTextExampleLabels = NessieRichTextLabels(
    command = {
        when (it) {
            NessieRichTextCommand.Bold -> "Bold"
            NessieRichTextCommand.Italic -> "Italic"
            NessieRichTextCommand.Heading2 -> "Heading 2"
            NessieRichTextCommand.Heading3 -> "Heading 3"
            NessieRichTextCommand.BulletList -> "Bullet list"
            NessieRichTextCommand.NumberedList -> "Numbered list"
            NessieRichTextCommand.Quote -> "Quote"
            NessieRichTextCommand.InlineCode -> "Inline code"
            NessieRichTextCommand.CodeBlock -> "Code block"
            NessieRichTextCommand.Link -> "Link"
            NessieRichTextCommand.LinkRemove -> "Remove link"
            NessieRichTextCommand.AlignLeft -> "Align left"
            NessieRichTextCommand.AlignCenter -> "Center"
            NessieRichTextCommand.AlignRight -> "Align right"
            NessieRichTextCommand.Underline -> "Underline"
            NessieRichTextCommand.Strike -> "Strikethrough"
        }
    },
    linkUrl = "Link URL", save = "Save", cancel = "Cancel",
)

@Composable
internal fun InputsPage() {
    var name by remember { mutableStateOf("Quarterly review") }
    var email by remember { mutableStateOf("ana@") }
    var secret by remember { mutableStateOf("hunter2") }
    var empty by remember { mutableStateOf("") }
    var notes by remember {
        mutableStateOf("Customer asked for the invoice to be split across two cost centres.")
    }
    var message by remember { mutableStateOf("## Follow-up\nThanks for the **review**.\n- Send the final invoice") }
    var query by remember { mutableStateOf("invoice") }
    var priority by remember { mutableStateOf<String?>("normal") }
    var owner by remember { mutableStateOf<String?>(null) }
    var view by remember { mutableStateOf("list") }
    var tab by remember { mutableStateOf("open") }
    var seats by remember { mutableIntStateOf(3) }
    var due by remember { mutableStateOf(Date(EXAMPLE_DATE_MILLIS)) }
    Specimen("NessieFormField", "Label above, help or error below. Wraps any input.") {
        NessieFormField("Title", isRequired = true, help = "Shown in the list and in notifications.") {
            NessieTextField(name, { name = it }, "Add a title")
        }
        NessieFormField("Email", error = "Enter a full email address.") {
            NessieTextField(email, { email = it }, "name@company.com", icon = NessieIconName.Mail, hasError = true)
        }
    }
    Specimen("NessieTextField") {
        NessieTextField(empty, { empty = it }, "Placeholder")
        NessieTextField(empty, { empty = it }, "Search people", icon = NessieIconName.Search)
        NessieTextField(secret, { secret = it }, "API key", icon = NessieIconName.Key, isSecure = true)
        NessieTextField(name, { name = it }, "Disabled", enabled = false)
    }
    Specimen("NessieTextArea", "Grows from its minimum to its maximum, then scrolls.") {
        NessieTextArea(notes, { notes = it }, "Add a note")
    }
    Specimen("NessieRichTextEditor", "Select text to format it or add a link.") {
        NessieRichTextEditor(message, { message = it }, "Message", richTextExampleLabels)
    }
    Specimen("NessieSearchField", "Filters the list under it as you type.") {
        NessieSearchField(query, { query = it }, placeholder = "Search tickets")
        NessieSearchField(empty, { empty = it }, placeholder = "Search tickets")
    }
    Specimen("NessieSelect", "A short, fixed list. A long or searchable one: NessieSelectSheet.") {
        NessieSelect("Priority", priority, { priority = it }, priorities)
        NessieSelect("Choose an owner", owner, { owner = it }, listOf(NessieOption("ana", "Ana Novak")))
        NessieSelect("Choose an owner", owner, { owner = it }, emptyList(), hasError = true)
    }
    Specimen("NessieSegmentedControl", "Two to four views of the same thing.") {
        NessieSegmentedControl(
            "View",
            view,
            { view = it },
            listOf(NessieOption("list", "List"), NessieOption("board", "Board"), NessieOption("calendar", "Calendar")),
        )
    }
    Specimen("NessieTabStrip", "More than four views, long titles, or counts.", bleeds = true) {
        NessieTabStrip(
            tab,
            { tab = it },
            listOf(
                NessieTab("open", "Open", count = 12),
                NessieTab("waiting", "Waiting", count = 4),
                NessieTab("closed", "Closed"),
                NessieTab("activity", "Activity"),
                NessieTab("files", "Files"),
            ),
        )
    }
    Specimen("NessieStepper") {
        NessieStepper("Seats", seats, { seats = it }, min = 1, max = 20)
    }
    Specimen("NessieDateField") {
        NessieDateField("Due", due, { due = it })
        NessieDateField("Starts", due, { due = it }, mode = NessieDateMode.DateTime)
    }
}
