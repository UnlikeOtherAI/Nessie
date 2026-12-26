package works.nessie.ui.gallery

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import works.nessie.ui.NessieAttachmentPill
import works.nessie.ui.NessieAvatar
import works.nessie.ui.NessieAvatarShape
import works.nessie.ui.NessieBarAction
import works.nessie.ui.NessieBarLeading
import works.nessie.ui.NessieBottomBar
import works.nessie.ui.NessieBubble
import works.nessie.ui.NessieButton
import works.nessie.ui.NessieButtonRow
import works.nessie.ui.NessieButtonSize
import works.nessie.ui.NessieButtonVariant
import works.nessie.ui.NessieChoiceRow
import works.nessie.ui.NessieColorRole
import works.nessie.ui.NessieComposer
import works.nessie.ui.NessieConversationRow
import works.nessie.ui.NessieFormField
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieMenuItem
import works.nessie.ui.NessieMessageRow
import works.nessie.ui.NessieMessageState
import works.nessie.ui.NessieOption
import works.nessie.ui.NessiePageHeader
import works.nessie.ui.NessiePageMargin
import works.nessie.ui.NessieReaction
import works.nessie.ui.NessieReactionChip
import works.nessie.ui.NessieReplySummary
import works.nessie.ui.NessieSection
import works.nessie.ui.NessieSectionStyle
import works.nessie.ui.NessieSheetAction
import works.nessie.ui.NessieSheetScaffold
import works.nessie.ui.NessieSpace
import works.nessie.ui.NessieTabBar
import works.nessie.ui.NessieTabItem
import works.nessie.ui.NessieText
import works.nessie.ui.NessieTextField
import works.nessie.ui.NessieTextRole
import works.nessie.ui.NessieTopBar
import works.nessie.ui.NessieTranscriptDivider
import works.nessie.ui.NessieTranscriptMark
import works.nessie.ui.NessieValueRow

private val people = listOf(
    NessieOption("ana", "Ana Novak", "Finance"),
    NessieOption("ben", "Ben Okoro", "Support"),
    NessieOption("chen", "Chen Li", "Sales"),
)

private val barOverflow = listOf(
    listOf(NessieMenuItem("Mark all read", NessieIconName.MarkRead, onClick = noop)),
    listOf(NessieMenuItem("Archive", NessieIconName.Archive, onClick = noop)),
)

@Composable
internal fun ScreensPage() {
    var tab by remember { mutableStateOf("inbox") }
    var owner by remember { mutableStateOf("ana") }
    var name by remember { mutableStateOf("Northwind Trading") }
    Specimen("NessieTopBar", "Where you are, the way back, two actions, More, and Send.", bleeds = true) {
        NoInsets {
            Column {
                NessieTopBar(
                    "Inbox",
                    leading = NessieBarLeading.Menu(onClick = noop),
                    actions = listOf(NessieBarAction(NessieIconName.Search, "Search", onClick = noop)),
                )
                NessieTopBar(
                    "Brightwater Ltd",
                    subtitle = "INV-20418",
                    leading = NessieBarLeading.Back(noop),
                    actions = listOf(
                        NessieBarAction(NessieIconName.Share, "Share", onClick = noop),
                        NessieBarAction(NessieIconName.Pencil, "Edit", onClick = noop),
                    ),
                    overflow = barOverflow,
                )
                NessieTopBar("New ticket", leading = NessieBarLeading.Close(noop))
                NessieTopBar(
                    "Ana Novak",
                    leading = NessieBarLeading.Back(noop),
                    overflow = barOverflow,
                    primary = NessieBarAction(NessieIconName.PaperPlane, "Send", onClick = noop),
                )
                NessieTopBar(
                    "Notifications",
                    actions = listOf(
                        NessieBarAction(NessieIconName.Notifications, "Alerts", badge = 4, onClick = noop),
                    ),
                )
            }
        }
    }
    Specimen("NessiePageHeader", "The heading of a page inside its scroll.", bleeds = true) {
        NessiePageHeader(
            "Invoices",
            subtitle = "Everything you have sent this year.",
            eyebrow = "Finance",
            trailing = {
                NessieButton(
                    "New",
                    noop,
                    icon = NessieIconName.Plus,
                    variant = NessieButtonVariant.Primary,
                    size = NessieButtonSize.Compact,
                )
            },
        )
    }
    Specimen("NessieTabBar", "Three to five destinations. Never an action.", bleeds = true) {
        NoInsets {
            NessieTabBar(
                tab,
                { tab = it },
                listOf(
                    NessieTabItem("inbox", "Inbox", NessieIconName.Inbox, badge = 3),
                    NessieTabItem("channels", "Channels", NessieIconName.Channel),
                    NessieTabItem("work", "Work", NessieIconName.Checklist),
                    NessieTabItem("clients", "Clients", NessieIconName.Contacts),
                    NessieTabItem("more", "More", NessieIconName.More),
                ),
            )
        }
    }
    Specimen(
        "NessieBottomBar",
        "The actions that finish a screen, pinned above the bottom edge.",
        bleeds = true,
    ) {
        Frame(150.dp) {
            FramePlaceholder()
            NessieBottomBar {
                NessieButtonRow {
                    NessieButton(
                        "Send invoice",
                        noop,
                        Modifier.weight(1f),
                        variant = NessieButtonVariant.Primary,
                        fullWidth = true,
                    )
                    NessieButton("Save draft", noop, Modifier.weight(1f), fullWidth = true)
                }
            }
        }
    }
    Specimen(
        "NessieSheetScaffold · NessieSheet",
        "A short task that returns here. Close, or Cancel and one action.",
        bleeds = true,
    ) {
        Frame(230.dp) {
            NessieSheetScaffold("Ticket details", noop, subtitle = "Read only") {
                NessieSection(style = NessieSectionStyle.Plain) {
                    NessieValueRow("Owner", "Ana Novak")
                    NessieValueRow("Created", "2 Dec")
                }
            }
        }
        Frame(230.dp) {
            NessieSheetScaffold("Rename client", noop, confirm = NessieSheetAction("Save", onClick = noop)) {
                NessiePageMargin {
                    NessieFormField("Name", isRequired = true) {
                        NessieTextField(name, { name = it }, "Client name")
                    }
                }
            }
        }
    }
    Specimen("NessieAttachmentPreview", "The full image or active PDF page.", bleeds = true) {
        Frame(230.dp) { AttachmentExample(Modifier.weight(1f)) }
    }
    Specimen(
        "NessieEmailCanvas", "An email in its own colours, phone or wide. Tap a block to change it; hold it to drag.",
        bleeds = true,
    ) { EmailCanvasExample() }
    Specimen("NessieEmailThumbnail", "A small drawing of an email for a list or a chooser.") { EmailThumbnailExample() }
    Specimen("NessieSelectSheet", "Picks from a long list, with search past eight choices.", bleeds = true) {
        Frame(280.dp) {
            NessieSheetScaffold("Owner", noop, scrolls = false) {
                NessieSection(style = NessieSectionStyle.Plain) {
                    for (person in people) {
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
    }
    Specimen(
        "NessieConfirm · NessieActions",
        "The system’s dialog and a short sheet of rows. See the “Sheets and dialogs” example.",
    ) {
        NessieText(
            "Confirm names the act (“Delete ticket”), never “OK”.",
            role = NessieTextRole.Label,
            color = NessieColorRole.InkMuted,
        )
    }
}

private val messageMenu = listOf(
    listOf(
        NessieMenuItem("Reply in thread", NessieIconName.Reply, onClick = noop),
        NessieMenuItem("Copy text", NessieIconName.Copy, onClick = noop),
    ),
)

private val addAction = NessieBarAction(NessieIconName.PlusCircle, "Add", onClick = noop)
private val dictateAction = NessieBarAction(NessieIconName.Microphone, "Dictate", onClick = noop)

@Composable
internal fun ConversationPage() {
    var selection by remember { mutableStateOf("invoices") }
    var draft by remember { mutableStateOf("") }
    var reply by remember { mutableStateOf("On it. I’ll send the split invoice today.") }
    Specimen("NessieConversationRow", "Select a conversation to highlight it.", bleeds = true) {
        NessieSection(style = NessieSectionStyle.Plain) {
            NessieConversationRow(
                "Daily invoices",
                preview = "Checking payments",
                time = "09:44",
                unreadCount = 124,
                sourceIcon = NessieIconName.CalendarClock,
                sourceLabel = "Schedule",
                isSelected = selection == "invoices",
                runningLabel = "Running",
                unreadLabel = "124 unread",
            ) { selection = "invoices" }
            NessieConversationRow(
                "Brightwater",
                preview = "Couldn’t open the attachment.",
                time = "09:31",
                sourceIcon = NessieIconName.Checklist,
                sourceLabel = "Project",
                isSelected = selection == "project",
                failedLabel = "Failed",
            ) { selection = "project" }
            NessieConversationRow(
                "Purchase order",
                preview = "I’ve attached it to the ticket.",
                time = "Mon",
                isSelected = selection == "order",
            ) { selection = "order" }
        }
    }
    Specimen("NessieTranscriptDivider", bleeds = true) {
        NessieTranscriptDivider("Yesterday")
        NessieTranscriptDivider("New messages", mark = NessieTranscriptMark.Unread)
    }
    Specimen(
        "NessieMessageRow",
        "Who, when, what. The body is the caller’s; the rest never varies.",
        bleeds = true,
    ) {
        NessieMessageRow(
            "Ana Novak",
            "09:41",
            { NessieAvatar("Ana Novak") },
            text = "Can we split the Brightwater invoice across two cost centres?",
            menu = messageMenu,
            onAuthor = noop,
        )
        NessieMessageRow(
            "Billing agent",
            "09:42",
            { NessieAvatar("Billing agent", icon = NessieIconName.Bot, shape = NessieAvatarShape.Tile) },
            text = "Yes. I’ve drafted both invoices; they need your approval before I send them.",
            tag = "Agent",
            note = "edited",
            reactions = listOf(NessieReaction("👍", 2, isMine = true), NessieReaction("🎉", 1)),
            menu = messageMenu,
        )
        NessieMessageRow("Ben Okoro", "09:44", { NessieAvatar("Ben Okoro") }, isHighlighted = true) {
            Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                NessieText("Here is the purchase order.")
                NessieAttachmentPill(
                    "PO-7731.pdf",
                    detail = "64 KB",
                    icon = NessieIconName.FileText,
                    onClick = noop,
                )
            }
        }
        NessieMessageRow(
            "You",
            "09:45",
            { NessieAvatar("Dana Petrova") },
            text = "Thanks both.",
            state = NessieMessageState.Sending,
        )
        NessieMessageRow(
            "You",
            "09:45",
            { NessieAvatar("Dana Petrova") },
            text = "Approve them, please.",
            state = NessieMessageState.Failed("Not sent. You’re offline."),
            onRetry = noop,
        )
    }
    Specimen("NessieBubble", "What a message says, where two or three talk rather than a team.") {
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
            NessieBubble(isMine = false) { NessieText("Swimming starts at four on Thursday.") }
            NessieBubble(isMine = true, Modifier.align(Alignment.End)) { NessieText("I’ll take them.") }
        }
    }
    Specimen("NessieReactionChip") {
        Flow {
            NessieReactionChip(NessieReaction("👍", 4, isMine = true), noop)
            NessieReactionChip(NessieReaction("❤️", 1), noop, isDisabled = true)
        }
    }
    Specimen("NessieReplySummary", "Opens the replies to a message.") {
        NessieReplySummary(
            "3 replies",
            noop,
            detail = "Last reply 2 h ago",
            unread = 2,
            names = listOf("Ana Novak", "Ben Okoro"),
            unreadLabel = "2 unread",
        )
        NessieReplySummary("1 reply", noop)
    }
    Specimen(
        "NessieComposer",
        "Pinned with NessieBottomBar. One action before the field, Send after it.",
    ) {
        NessieComposer(
            draft,
            { draft = it },
            "Message #finance",
            noop,
            leading = addAction,
            trailing = dictateAction,
        )
        NessieComposer(
            reply,
            { reply = it },
            "Message #finance",
            noop,
            leading = addAction,
            accessory = {
                NessieAttachmentPill(
                    "split-invoice.pdf",
                    detail = "120 KB",
                    icon = NessieIconName.FileText,
                    onRemove = noop,
                )
            },
        )
        NessieComposer(reply, { reply = it }, "Message #finance", noop, isBusy = true)
    }
}
