package works.nessie.ui.gallery

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import works.nessie.ui.NessieActions
import works.nessie.ui.NessieAttachmentPreview
import works.nessie.ui.NessieAvatar
import works.nessie.ui.NessieAvatarShape
import works.nessie.ui.NessieBarAction
import works.nessie.ui.NessieBarLeading
import works.nessie.ui.NessieBottomBar
import works.nessie.ui.NessieComposer
import works.nessie.ui.NessieConfirm
import works.nessie.ui.NessieFormField
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieListRow
import works.nessie.ui.NessieLoadMore
import works.nessie.ui.NessieMenuItem
import works.nessie.ui.NessieMessageRow
import works.nessie.ui.NessieMessageState
import works.nessie.ui.NessieOption
import works.nessie.ui.NessiePageMargin
import works.nessie.ui.NessiePagingState
import works.nessie.ui.NessieReaction
import works.nessie.ui.NessieRowAccessory
import works.nessie.ui.NessieRowLeading
import works.nessie.ui.NessieScreen
import works.nessie.ui.NessieScreenSurface
import works.nessie.ui.NessieScreenWidth
import works.nessie.ui.NessieSection
import works.nessie.ui.NessieSheetSize
import works.nessie.ui.NessieSelectSheet
import works.nessie.ui.NessieSheet
import works.nessie.ui.NessieSheetAction
import works.nessie.ui.NessieSpace
import works.nessie.ui.NessieTextField
import works.nessie.ui.NessieToast
import works.nessie.ui.NessieTone
import works.nessie.ui.NessieTopBar
import works.nessie.ui.NessieTranscriptDivider
import works.nessie.ui.NessieTranscriptMark

private data class ExampleMessage(
    val id: Int,
    val author: String,
    val time: String,
    val text: String,
    val isAgent: Boolean = false,
    val reactions: List<NessieReaction> = emptyList(),
)

private val firstMessages = listOf(
    ExampleMessage(1, "Ana Novak", "09:41", "Can we split the Brightwater invoice across two cost centres?"),
    ExampleMessage(
        2,
        "Billing agent",
        "09:42",
        "Yes. I’ve drafted both invoices; they need your approval before I send them.",
        isAgent = true,
        reactions = listOf(NessieReaction("👍", 2, isMine = true)),
    ),
    ExampleMessage(3, "Ben Okoro", "09:44", "The purchase order is attached to the ticket."),
)

private val transcriptMenu = listOf(
    listOf(
        NessieMenuItem("Reply in thread", NessieIconName.Reply, onClick = noop),
        NessieMenuItem("Copy text", NessieIconName.Copy, onClick = noop),
    ),
)

private const val SEND_MILLIS = 700L

/** How many of the first messages the reader has already seen. */
private const val READ_MESSAGES = 2

/**
 * A conversation. Copy this for a channel, a direct message, a ticket’s comments, a customer chat.
 *
 * Structure: `NessieScreen` with `scrolls = false` holding a scrolling column kept at its end;
 * `NessieLoadMore` titled “Earlier messages” as the first row, because history loads backwards and
 * only when asked; `NessieTranscriptDivider`s for days and for where the reader left off;
 * `NessieMessageRow`s; the `NessieComposer` in a `NessieBottomBar`. A message being sent is shown
 * at once and dimmed; one that failed says so under itself with a way to send it again.
 */
@Composable
internal fun ConversationExample(onBack: () -> Unit) {
    var draft by remember { mutableStateOf("") }
    var earlier by remember { mutableStateOf<NessiePagingState>(NessiePagingState.More) }
    var messages by remember { mutableStateOf(firstMessages) }
    var pending by remember { mutableStateOf<ExampleMessage?>(null) }
    val scope = rememberCoroutineScope()
    val transcript = rememberScrollState()
    // The transcript stays at its newest message as it grows and as the keyboard opens.
    LaunchedEffect(transcript.maxValue) { transcript.scrollTo(transcript.maxValue) }

    val send = {
        val text = draft.trim()
        if (pending == null && text.isNotEmpty()) {
            val message = ExampleMessage(messages.size + 1, "Dana Petrova", "now", text)
            pending = message
            draft = ""
            scope.launch {
                delay(SEND_MILLIS)
                messages = messages + message
                pending = null
            }
        }
    }
    val row: @Composable (ExampleMessage, NessieMessageState) -> Unit = { message, state ->
        key(message.id) {
            NessieMessageRow(
                message.author,
                message.time,
                {
                    NessieAvatar(
                        message.author,
                        icon = if (message.isAgent) NessieIconName.Bot else null,
                        shape = if (message.isAgent) NessieAvatarShape.Tile else NessieAvatarShape.Circle,
                    )
                },
                text = message.text.takeUnless { message.id == 3 },
                // NessieRichText uses the message content slot so links stay in the paragraph.
                content = {
                    if (message.id == 3) RichTextSample()
                },
                tag = if (message.isAgent) "Agent" else null,
                state = state,
                reactions = message.reactions,
                menu = transcriptMenu,
            )
        }
    }

    NessieScreen(
        width = NessieScreenWidth.Full,
        scrolls = false,
        topBar = {
            NessieTopBar(
                "#finance",
                leading = NessieBarLeading.Back(onBack),
                actions = listOf(NessieBarAction(NessieIconName.Search, "Search", onClick = noop)),
                overflow = listOf(
                    listOf(
                        NessieMenuItem("Members", NessieIconName.Users, onClick = noop),
                        NessieMenuItem("Mute", NessieIconName.Mute, onClick = noop),
                    ),
                ),
            )
        },
        bottomBar = {
            NessieBottomBar {
                NessieComposer(
                    draft,
                    { draft = it },
                    "Message #finance",
                    { send() },
                    isBusy = pending != null,
                    leading = NessieBarAction(NessieIconName.PlusCircle, "Add", onClick = noop),
                    trailing = NessieBarAction(NessieIconName.Microphone, "Dictate", onClick = noop),
                )
            }
        },
    ) {
        Column(
            Modifier.fillMaxSize().verticalScroll(transcript).padding(vertical = NessieSpace.s8),
            verticalArrangement = Arrangement.Bottom,
        ) {
            NessieLoadMore(earlier, { earlier = NessiePagingState.Finished }, title = "Earlier messages")
            NessieTranscriptDivider("Today")
            for (message in messages.take(READ_MESSAGES)) row(message, NessieMessageState.Sent)
            NessieTranscriptDivider("New messages", mark = NessieTranscriptMark.Unread)
            for (message in messages.drop(READ_MESSAGES)) row(message, NessieMessageState.Sent)
            pending?.let { row(it, NessieMessageState.Sending) }
        }
    }
}

/**
 * Everything that opens over a screen. Copy the one that fits; do not invent a fifth.
 *
 * - `NessieSheet`: a short task that returns here. With a `confirm` action it shows Cancel and that
 *   action; without one it shows Close.
 * - `NessieSelectSheet`: picking from a long list.
 * - `NessieConfirm`: before something that cannot be taken back. The button names the act.
 * - `NessieActions`: a few ways to go on from one tap.
 * - `NessieAttachmentPreview`: a local attachment shown in a large sheet.
 * - `toast` on `NessieScreen`: a passing confirmation, with one action to take it back.
 */
@Composable
internal fun OverlaysExample(onBack: () -> Unit) {
    var showPreview by remember { mutableStateOf(false) }
    var showRename by remember { mutableStateOf(false) }
    var showOwner by remember { mutableStateOf(false) }
    var showActions by remember { mutableStateOf(false) }
    var confirmingDelete by remember { mutableStateOf(false) }
    var toast by remember { mutableStateOf<NessieToast?>(null) }
    var name by remember { mutableStateOf("Northwind Trading") }
    var owner by remember { mutableStateOf<String?>("Ana Novak") }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = { NessieTopBar("Client", leading = NessieBarLeading.Back(onBack)) },
        toast = toast,
        onDismissToast = { toast = null },
    ) {
        NessieSection(title = "Sheets", footer = "A sheet is for a task that ends where it started.") {
            NessieListRow(
                "Proof.pdf",
                leading = NessieRowLeading.Icon(NessieIconName.FileText),
                accessory = NessieRowAccessory.Chevron,
                onClick = { showPreview = true },
            )
            NessieListRow(
                "Rename",
                leading = NessieRowLeading.Icon(NessieIconName.Pencil),
                accessory = NessieRowAccessory.Value(name),
                onClick = { showRename = true },
            )
            NessieListRow(
                "Owner",
                leading = NessieRowLeading.Icon(NessieIconName.Person),
                accessory = NessieRowAccessory.Value(owner ?: "No one"),
                onClick = { showOwner = true },
            )
        }
        NessieSection(title = "Dialogs") {
            NessieListRow(
                "Share or export",
                leading = NessieRowLeading.Icon(NessieIconName.Share),
                accessory = NessieRowAccessory.Chevron,
                onClick = { showActions = true },
            )
            NessieListRow(
                "Delete client",
                leading = NessieRowLeading.Icon(NessieIconName.Trash, NessieTone.Danger),
                destructive = true,
                onClick = { confirmingDelete = true },
            )
        }
        NessieSection(title = "Toast") {
            NessieListRow(
                "Archive",
                leading = NessieRowLeading.Icon(NessieIconName.Archive),
                onClick = { toast = NessieToast("Client archived", actionTitle = "Undo") },
            )
        }
    }
    NessieSheet("Proof.pdf", showPreview, { showPreview = false }, size = NessieSheetSize.Large, scrolls = false) {
        var page by remember { mutableStateOf(1) }
        NessieAttachmentPreview("Proof.pdf", proofImage(page), "Loading…", Modifier.weight(1f),
            page = page, pageCount = 2, onPageChange = { page = it })
    }
    NessieSheet(
        "Rename client",
        showRename,
        { showRename = false },
        confirm = NessieSheetAction("Save", enabled = name.isNotEmpty()) { showRename = false },
    ) {
        NessiePageMargin {
            NessieFormField("Name", isRequired = true) {
                NessieTextField(name, { name = it }, "Client name")
            }
        }
    }
    NessieSelectSheet(
        "Owner",
        showOwner,
        { showOwner = false },
        owners.map { NessieOption(it, it) },
        emptyTitle = "No one matches",
        value = owner,
        onChange = { owner = it },
    )
    NessieActions(
        "Northwind Trading",
        showActions,
        { showActions = false },
        listOf(
            NessieMenuItem("Share link", NessieIconName.Link, onClick = noop),
            NessieMenuItem("Export as PDF", NessieIconName.Download, onClick = noop),
        ),
    )
    NessieConfirm(
        isPresented = confirmingDelete,
        title = "Delete Northwind Trading?",
        confirmTitle = "Delete client",
        cancelTitle = "Keep client",
        onConfirm = { toast = NessieToast("Client deleted") },
        onDismiss = { confirmingDelete = false },
        message = "Its tickets and invoices are kept. This cannot be undone.",
    )
}
