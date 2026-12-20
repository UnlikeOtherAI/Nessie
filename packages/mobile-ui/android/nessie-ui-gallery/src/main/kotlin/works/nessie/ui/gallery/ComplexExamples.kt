package works.nessie.ui.gallery

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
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
import works.nessie.ui.NessieMenu
import works.nessie.ui.NessieMenuItem
import works.nessie.ui.NessieMessageRow
import works.nessie.ui.NessieMessageState
import works.nessie.ui.NessieMoreButton
import works.nessie.ui.NessieOption
import works.nessie.ui.NessiePageMargin
import works.nessie.ui.NessieReaction
import works.nessie.ui.NessieReactionChip
import works.nessie.ui.NessieReplySummary
import works.nessie.ui.NessieScreen
import works.nessie.ui.NessieScreenSurface
import works.nessie.ui.NessieScreenWidth
import works.nessie.ui.NessieSection
import works.nessie.ui.NessieSectionStyle
import works.nessie.ui.NessieSelectSheet
import works.nessie.ui.NessieSheetAction
import works.nessie.ui.NessieSheetScaffold
import works.nessie.ui.NessieSpace
import works.nessie.ui.NessieTextField
import works.nessie.ui.NessieToast
import works.nessie.ui.NessieToastHost
import works.nessie.ui.NessieTopBar
import works.nessie.ui.NessieTranscriptDivider
import works.nessie.ui.NessieTranscriptMark

private val chatActionsMenu = listOf(
    listOf(
        NessieMenuItem("Reply in thread", NessieIconName.Reply, onClick = noop),
        NessieMenuItem("Copy text", NessieIconName.Copy, onClick = noop),
        NessieMenuItem("Pin message", NessieIconName.Pin, onClick = noop),
    ),
    listOf(NessieMenuItem("Delete message", NessieIconName.Trash, destructive = true, onClick = noop)),
)

private val overlayPeople = listOf(
    NessieOption("ana", "Ana Novak", "Finance"),
    NessieOption("ben", "Ben Okoro", "Support"),
    NessieOption("chen", "Chen Li", "Sales"),
)

/**
 * Complex chat composition: inbox rows, message actions, reactions, reply threads, attachments,
 * failed retry and a staged composer. Copy parts of this when building Channels, Threads or Clients.
 */
@Composable
internal fun ChatActionsExample(onBack: () -> Unit) {
    var selectedChat by remember { mutableStateOf("finance") }
    var draft by remember { mutableStateOf("Approved — please send both split invoices today.") }
    var reacted by remember { mutableStateOf(true) }

    NessieScreen(
        width = NessieScreenWidth.Full,
        topBar = {
            NessieTopBar(
                "Chat actions",
                subtitle = "#finance · 3 unread",
                leading = NessieBarLeading.Back(onBack),
                actions = listOf(NessieBarAction(NessieIconName.Search, "Search", onClick = noop)),
                overflow = chatActionsMenu,
            )
        },
        bottomBar = {
            NessieBottomBar {
                NessieComposer(
                    draft,
                    { draft = it },
                    "Reply in #finance",
                    noop,
                    leading = NessieBarAction(NessieIconName.PlusCircle, "Add", onClick = noop),
                    accessory = {
                        NessieAttachmentPill(
                            "PO-7731.pdf",
                            detail = "64 KB",
                            icon = NessieIconName.FileText,
                            onRemove = noop,
                        )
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
        NessieTranscriptDivider("Today · #finance")
        NessieMessageRow(
            "Billing agent",
            "09:42",
            { NessieAvatar("Billing agent", icon = NessieIconName.Bot, shape = NessieAvatarShape.Tile) },
            tag = "Agent",
            note = "edited",
            reactions = listOf(
                NessieReaction("👍", if (reacted) 2 else 1, isMine = reacted),
                NessieReaction("🎉", 1),
            ),
            menu = chatActionsMenu,
            onReact = { reacted = !reacted },
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                RichTextSample()
                NessieAttachmentPill(
                    "INV-20418-split.pdf",
                    detail = "120 KB",
                    icon = NessieIconName.FileText,
                    onClick = noop,
                )
                Flow {
                    NessieReactionChip(
                        NessieReaction("👍", if (reacted) 2 else 1, isMine = reacted),
                        { reacted = !reacted },
                    )
                    NessieMenu(chatActionsMenu, label = "Message actions") {
                        NessieButton(
                            "Message actions",
                            noop,
                            icon = NessieIconName.ChevronDown,
                            size = NessieButtonSize.Compact,
                        )
                    }
                    NessieMoreButton(chatActionsMenu)
                }
                NessieReplySummary(
                    "3 replies",
                    noop,
                    detail = "Last reply 4 m ago",
                    unread = 2,
                    names = listOf("Ana Novak", "Ben Okoro"),
                    unreadLabel = "2 unread",
                )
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
            state = NessieMessageState.Failed("Not sent. You’re offline."),
            onRetry = noop,
        )
    }
}

/**
 * Concrete open states of every complex overlay: form sheet, searchable select sheet, paginated
 * attachment preview and confirmation toast.
 */
@Composable
internal fun OverlayStatesExample(onBack: () -> Unit) {
    var name by remember { mutableStateOf("Northwind Trading") }
    var owner by remember { mutableStateOf("ana") }
    var showSelect by remember { mutableStateOf(false) }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        width = NessieScreenWidth.Full,
        topBar = { NessieTopBar("Open overlays", leading = NessieBarLeading.Back(onBack)) },
    ) {
        Specimen("NessieSheetScaffold", "Open form sheet with Save and Cancel.", bleeds = true) {
            Frame(220.dp) {
                NessieSheetScaffold("Rename client", noop, confirm = NessieSheetAction("Save", onClick = noop)) {
                    NessiePageMargin {
                        NessieFormField("Name", isRequired = true) {
                            NessieTextField(name, { name = it }, "Client name")
                        }
                    }
                }
            }
        }
        Specimen("NessieSelectSheet", "Open picker sheet with active selection.", bleeds = true) {
            Frame(270.dp) {
                NessieSheetScaffold("Owner", noop, scrolls = false) {
                    NessieSection(style = NessieSectionStyle.Plain) {
                        for (person in overlayPeople) {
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
        Specimen("NessieAttachmentPreview", "Open attachment preview with PDF pagination.", bleeds = true) {
            Frame(240.dp) {
                NessieAttachmentPreview(
                    "Proof.pdf",
                    proofImage(1),
                    "Loading…",
                    Modifier.weight(1f),
                    page = 1,
                    pageCount = 2,
                    onPageChange = {},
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
