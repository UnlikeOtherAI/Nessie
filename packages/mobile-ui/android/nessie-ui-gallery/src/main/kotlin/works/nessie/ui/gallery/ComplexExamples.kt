package works.nessie.ui.gallery

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import works.nessie.ui.NessieAttachmentPill
import works.nessie.ui.NessieAttachmentPreview
import works.nessie.ui.NessieAvatar
import works.nessie.ui.NessieAvatarShape
import works.nessie.ui.NessieBarAction
import works.nessie.ui.NessieBarLeading
import works.nessie.ui.NessieBottomBar
import works.nessie.ui.NessieButton
import works.nessie.ui.NessieButtonSize
import works.nessie.ui.NessieChoiceRow
import works.nessie.ui.NessieComposer
import works.nessie.ui.NessieConversationRow
import works.nessie.ui.NessieFormField
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieInset
import works.nessie.ui.NessieMenuItem
import works.nessie.ui.NessieMessageRow
import works.nessie.ui.NessieMessageState
import works.nessie.ui.NessieOption
import works.nessie.ui.NessiePageMargin
import works.nessie.ui.NessieReaction
import works.nessie.ui.NessieReplySummary
import works.nessie.ui.NessieScreen
import works.nessie.ui.NessieScreenSurface
import works.nessie.ui.NessieScreenWidth
import works.nessie.ui.NessieSearchField
import works.nessie.ui.NessieSection
import works.nessie.ui.NessieSectionStyle
import works.nessie.ui.NessieSelectSheet
import works.nessie.ui.NessieSheetAction
import works.nessie.ui.NessieSheetScaffold
import works.nessie.ui.NessieSpace
import works.nessie.ui.NessieText
import works.nessie.ui.NessieTextField
import works.nessie.ui.NessieTextRole
import works.nessie.ui.NessieToast
import works.nessie.ui.NessieToastHost
import works.nessie.ui.NessieTopBar
import works.nessie.ui.NessieTranscriptDivider
import works.nessie.ui.NessieTranscriptMark

private const val RETRY_DELAY_MS = 500L

private val overlayPeople = listOf(
    NessieOption("ana", "Ana Novak", "Finance"),
    NessieOption("ben", "Ben Okoro", "Support"),
    NessieOption("chen", "Chen Li", "Sales"),
    NessieOption("dana", "Dana Petrova", "Operations"),
    NessieOption("eli", "Eli Stone", "Engineering"),
    NessieOption("fiona", "Fiona Patel", "Legal"),
    NessieOption("gabe", "Gabe Morales", "Billing"),
    NessieOption("hana", "Hana Kovar", "Accounts"),
    NessieOption("ivan", "Ivan Rossi", "Advisory"),
)

/**
 * Complex chat composition: selectable conversation rows, one canonical message with rich text,
 * attachment, reactions, overflow actions and expandable reply thread, plus sending/failed retry
 * states and a pinned composer with a removable staged attachment.
 */
@Composable
internal fun ChatActionsExample(onBack: () -> Unit) {
    var selectedChat by remember { mutableStateOf("finance") }
    var financeDraft by remember { mutableStateOf("Approved — please send both split invoices today.") }
    var poDraft by remember { mutableStateOf("Re-uploading PO-7731.pdf now.") }
    var liked by remember { mutableStateOf(true) }
    var celebrated by remember { mutableStateOf(false) }
    var showThread by remember { mutableStateOf(false) }
    var failedState by remember {
        mutableStateOf<NessieMessageState>(NessieMessageState.Failed("Not sent. You’re offline."))
    }
    var hasAttachment by remember { mutableStateOf(true) }
    val scope = rememberCoroutineScope()

    val actionsMenu = listOf(
        listOf(
            NessieMenuItem("Reply in thread", NessieIconName.Reply) { showThread = !showThread },
            NessieMenuItem("Copy text", NessieIconName.Copy, onClick = noop),
            NessieMenuItem("Pin message", NessieIconName.Pin, onClick = noop),
        ),
        listOf(NessieMenuItem("Delete message", NessieIconName.Trash, destructive = true, onClick = noop)),
    )
    val draft = if (selectedChat == "finance") financeDraft else poDraft

    NessieScreen(
        width = NessieScreenWidth.Full,
        spacing = NessieSpace.s8,
        topBar = {
            NessieTopBar(
                if (selectedChat == "finance") "#finance · Actions" else "#brightwater-po · Actions",
                leading = NessieBarLeading.Back(onBack),
                actions = listOf(NessieBarAction(NessieIconName.Search, "Search", onClick = noop)),
                overflow = actionsMenu,
            )
        },
        bottomBar = {
            NessieBottomBar {
                NessieComposer(
                    draft,
                    { if (selectedChat == "finance") financeDraft = it else poDraft = it },
                    if (selectedChat == "finance") "Reply in #finance" else "Reply in #brightwater-po",
                    noop,
                    leading = NessieBarAction(NessieIconName.PlusCircle, "Add") { hasAttachment = true },
                    accessory = if (hasAttachment) {
                        {
                            NessieAttachmentPill(
                                "PO-7731.pdf",
                                detail = "64 KB",
                                icon = NessieIconName.FileText,
                                onRemove = { hasAttachment = false },
                            )
                        }
                    } else {
                        null
                    },
                )
            }
        },
    ) {
        NessieSection(title = "Active conversations", style = NessieSectionStyle.Plain) {
            NessieConversationRow(
                "Daily invoices",
                preview = "Drafted both invoices for approval.",
                time = "09:44",
                unreadCount = 3,
                sourceIcon = NessieIconName.CalendarClock,
                sourceLabel = "Schedule",
                isSelected = selectedChat == "finance",
                runningLabel = "Running",
                unreadLabel = "3 unread",
            ) { selectedChat = "finance" }
            NessieConversationRow(
                "Brightwater PO",
                preview = "Attachment failed to sync.",
                time = "09:31",
                sourceIcon = NessieIconName.Checklist,
                sourceLabel = "Project",
                isSelected = selectedChat == "po",
                failedLabel = "Failed",
            ) { selectedChat = "po" }
        }
        NessieTranscriptDivider(if (selectedChat == "finance") "Today · #finance" else "Today · #brightwater-po")
        NessieMessageRow(
            "Billing agent",
            "09:42",
            { NessieAvatar("Billing agent", icon = NessieIconName.Bot, shape = NessieAvatarShape.Tile) },
            tag = "Agent",
            note = "edited",
            reactions = listOf(
                NessieReaction("👍", if (liked) 2 else 1, isMine = liked),
                NessieReaction("🎉", if (celebrated) 2 else 1, isMine = celebrated),
            ),
            menu = actionsMenu,
            onReact = { reaction ->
                if (reaction.emoji == "👍") liked = !liked else if (reaction.emoji == "🎉") celebrated = !celebrated
            },
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s6)) {
                if (selectedChat == "finance") {
                    RichTextSample()
                    NessieAttachmentPill(
                        "INV-20418-split.pdf",
                        detail = "120 KB",
                        icon = NessieIconName.FileText,
                        onClick = noop,
                    )
                } else {
                    NessieText("PO-7731.pdf timed out during upload; retry or re-attach below.")
                }
                NessieReplySummary(
                    if (showThread) "Hide 3 replies" else "3 replies",
                    { showThread = !showThread },
                    detail = "Last reply 4 m ago",
                    unread = if (showThread) 0 else 2,
                    names = listOf("Ana Novak", "Ben Okoro"),
                    unreadLabel = "2 unread",
                )
                if (showThread) {
                    NessieInset {
                        NessieText("Ana Novak: Split 60/40 between UK and CZ cost centres.", role = NessieTextRole.Label)
                    }
                }
            }
        }
        NessieTranscriptDivider("Delivery states", mark = NessieTranscriptMark.Unread)
        NessieMessageRow(
            "You",
            "09:45",
            { NessieAvatar("Dana Petrova") },
            text = "Sending the purchase order reference now.",
            state = NessieMessageState.Sending,
        )
        NessieMessageRow(
            "You",
            "09:45",
            { NessieAvatar("Dana Petrova") },
            text = "Approve both invoices and notify Brightwater.",
            state = failedState,
            onRetry = {
                failedState = NessieMessageState.Sending
                scope.launch {
                    delay(RETRY_DELAY_MS)
                    failedState = NessieMessageState.Sent
                }
            },
        )
    }
}

/**
 * Concrete open states of complex overlays: form sheet, searchable select sheet (>8 choices),
 * paginated attachment preview and confirmation toast.
 */
@Composable
internal fun OverlayStatesExample(onBack: () -> Unit) {
    var name by remember { mutableStateOf("Northwind Trading") }
    var owner by remember { mutableStateOf("ana") }
    var query by remember { mutableStateOf("") }
    var page by remember { mutableStateOf(1) }
    var showSelect by remember { mutableStateOf(false) }
    val filtered = overlayPeople.filter {
        query.isBlank() || it.title.contains(query, ignoreCase = true) ||
            it.detail.orEmpty().contains(query, ignoreCase = true)
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        width = NessieScreenWidth.Full,
        topBar = { NessieTopBar("Open overlays", leading = NessieBarLeading.Back(onBack)) },
    ) {
        Specimen("NessieSheetScaffold", "Open form sheet with Save and Cancel.", bleeds = true) {
            Frame(210.dp) {
                NessieSheetScaffold("Rename client", noop, confirm = NessieSheetAction("Save", onClick = noop)) {
                    NessiePageMargin {
                        NessieFormField("Name", isRequired = true) {
                            NessieTextField(name, { name = it }, "Client name")
                        }
                    }
                }
            }
        }
        Specimen("NessieSelectSheet", "Searchable picker sheet (9 choices trigger search).", bleeds = true) {
            Frame(310.dp) {
                NessieSheetScaffold("Owner", { showSelect = true }, scrolls = false) {
                    Box(Modifier.padding(horizontal = NessieSpace.s16, vertical = NessieSpace.s8)) {
                        NessieSearchField(query, { query = it }, placeholder = "Search people")
                    }
                    NessieSection(style = NessieSectionStyle.Plain) {
                        for (person in filtered.take(3)) {
                            NessieChoiceRow(
                                person.title,
                                owner == person.value,
                                { owner = person.value },
                                detail = person.detail,
                            )
                        }
                    }
                }
            }
            NessiePageMargin {
                NessieButton("Open live searchable picker", { showSelect = true }, size = NessieButtonSize.Compact)
            }
        }
        Specimen("NessieAttachmentPreview", "Paginated attachment preview (page $page of 2).", bleeds = true) {
            Frame(230.dp) {
                NessieAttachmentPreview(
                    "Proof.pdf",
                    proofImage(page),
                    "Loading…",
                    Modifier.weight(1f),
                    page = page,
                    pageCount = 2,
                    onPageChange = { page = it },
                )
            }
        }
        Specimen("NessieToastHost", "Visible passing confirmation with Undo.", bleeds = true) {
            Frame(110.dp) {
                FramePlaceholder()
                NessieToastHost(
                    NessieToast("Client archived", actionTitle = "Undo", seconds = 3600),
                    noop,
                )
            }
        }
    }
    NessieSelectSheet(
        "Owner",
        showSelect,
        { showSelect = false },
        overlayPeople,
        emptyTitle = "No one matches",
        value = owner,
        onChange = { owner = it },
    )
}
