package works.nessie.ui.gallery

import androidx.compose.foundation.layout.Box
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
import works.nessie.ui.NessieButton
import works.nessie.ui.NessieButtonRow
import works.nessie.ui.NessieButtonSize
import works.nessie.ui.NessieButtonVariant
import works.nessie.ui.NessieCard
import works.nessie.ui.NessieCardHeader
import works.nessie.ui.NessieCodeBlock
import works.nessie.ui.NessieColorRole
import works.nessie.ui.NessieDisclosure
import works.nessie.ui.NessieEmptyState
import works.nessie.ui.NessieErrorState
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieInset
import works.nessie.ui.NessieLoadMore
import works.nessie.ui.NessieMediaKind
import works.nessie.ui.NessieMediaPhase
import works.nessie.ui.NessieMediaState
import works.nessie.ui.NessieNotice
import works.nessie.ui.NessiePager
import works.nessie.ui.NessiePagingState
import works.nessie.ui.NessieProgressBar
import works.nessie.ui.NessieSaveState
import works.nessie.ui.NessieSaveStatus
import works.nessie.ui.NessieSkeleton
import works.nessie.ui.NessieSkeletonVariant
import works.nessie.ui.NessieSpinner
import works.nessie.ui.NessieStatGrid
import works.nessie.ui.NessieStatTile
import works.nessie.ui.NessieStateLayout
import works.nessie.ui.NessieStep
import works.nessie.ui.NessieStepList
import works.nessie.ui.NessieStepState
import works.nessie.ui.NessieText
import works.nessie.ui.NessieTextRole
import works.nessie.ui.NessieTimelineItem
import works.nessie.ui.NessieToast
import works.nessie.ui.NessieToastHost
import works.nessie.ui.NessieTone
import works.nessie.ui.NessieValueRow

@Composable
internal fun ContainersPage() {
    var open by remember { mutableStateOf(true) }
    var closed by remember { mutableStateOf(false) }
    Specimen(
        "NessieCard · NessieCardHeader · NessieInset",
        "One self-contained thing. A card never holds a card.",
    ) {
        NessieCard {
            NessieCardHeader(
                "Send the renewal reminder?",
                eyebrow = "Approval",
                status = "Waiting",
                tone = NessieTone.Warning,
            )
            NessieText(
                "Billing agent wants to email 14 customers whose plans renew this week.",
                role = NessieTextRole.Label,
                color = NessieColorRole.InkMuted,
            )
            NessieInset {
                NessieText("Hi {first name}, your plan renews on Friday…", role = NessieTextRole.Label)
            }
            NessieButtonRow {
                NessieButton(
                    "Approve",
                    noop,
                    variant = NessieButtonVariant.Primary,
                    size = NessieButtonSize.Compact,
                )
                NessieButton("Decline", noop, size = NessieButtonSize.Compact)
            }
        }
    }
    Specimen("NessieNotice", "Something the reader needs to know here, with what to do about it.") {
        NessieNotice("Your trial ends in 3 days.", tone = NessieTone.Info)
        NessieNotice(
            "Changes are live for everyone in the team.",
            title = "Published",
            tone = NessieTone.Success,
            onDismiss = noop,
        )
        NessieNotice(
            "This mailbox has not synced since Tuesday.",
            title = "Reconnect needed",
            tone = NessieTone.Warning,
        ) {
            NessieButton(
                "Reconnect",
                noop,
                variant = NessieButtonVariant.Tinted,
                size = NessieButtonSize.Compact,
            )
        }
        NessieNotice("We couldn’t reach the payment provider. Nothing was charged.", tone = NessieTone.Danger) {
            NessieButton("Try again", noop, size = NessieButtonSize.Compact)
        }
        NessieNotice("Only owners can change this.", tone = NessieTone.Neutral)
    }
    Specimen("NessieDisclosure", "Detail most readers skip.", bleeds = true) {
        NessieDisclosure("Advanced", open, { open = it }, detail = "Timeouts and retries") {
            NessieValueRow("Timeout", "30 s")
            NessieValueRow("Retries", "3")
        }
        NessieDisclosure("Raw response", closed, { closed = it }) {
            NessieCodeBlock("{}")
        }
    }
    Specimen("NessieStatTile · NessieStatGrid", "A number someone acts on. Not decoration.") {
        NessieStatGrid {
            NessieStatTile("Open tickets", "42", caption = "6 due today")
            NessieStatTile("Overdue", "5", caption = "Oldest 9 days", tone = NessieTone.Danger)
            NessieStatTile("Cash", "£18.4k", caption = "+£2.1k this week", tone = NessieTone.Success)
            NessieStatTile("Awaiting approval", "3", tone = NessieTone.Warning)
        }
    }
    Specimen("NessieProgressBar", "Work of known length.") {
        NessieProgressBar(0.35f, "Importing contacts, 350 of 1,000")
        NessieProgressBar(1f, "Import finished", tone = NessieTone.Success)
        NessieProgressBar(0.6f, "Storage almost full", tone = NessieTone.Warning)
    }
    Specimen("NessieStepList", "The steps of a setup or a run, each saying where it stands.") {
        NessieStepList(
            listOf(
                NessieStep("Connect the mailbox", NessieStepState.Done, "ana@brightwater.example"),
                NessieStep("Choose who can see it", NessieStepState.Current),
                NessieStep("Send a test message", NessieStepState.Pending),
                NessieStep("Verify the domain", NessieStepState.Failed, "The DNS record was not found."),
            ),
        )
    }
    Specimen("NessieTimelineItem", "What happened, newest first or oldest first, never mixed.") {
        Column {
            NessieTimelineItem("Ana moved this to Review", meta = "Today 09:41", tone = NessieTone.Accent)
            NessieTimelineItem("Billing agent attached an invoice", meta = "Yesterday") {
                NessieAttachmentPill(
                    "INV-20418.pdf",
                    detail = "212 KB",
                    icon = NessieIconName.FileText,
                    onClick = noop,
                )
            }
            NessieTimelineItem("Ticket created", meta = "2 Dec", tone = NessieTone.Success, isLast = true)
        }
    }
    Specimen("NessieCodeBlock", "Text a machine reads: an identifier, a command, a log.") {
        NessieCodeBlock("curl -fsS https://api.example.com/health\n{\"status\":\"ok\"}")
    }
    Specimen("NessieVectorImage", "An SVG file: fitted to the column, then opened larger to drag and pinch.") {
        VectorSpecimens()
    }
    Specimen("NessieDrawnPage", "A page somebody else designed, in its own colours: tap it, drag it, pinch it.") {
        DrawnSpecimens()
    }
    Specimen("NessieAttachmentPill", "A file: attached, uploading, or removable.") {
        NessieAttachmentPill(
            "Q4-forecast.xlsx",
            detail = "1.2 MB",
            icon = NessieIconName.FileSpreadsheet,
            onClick = noop,
        )
        NessieAttachmentPill(
            "site-photo.jpg",
            detail = "Uploading…",
            icon = NessieIconName.FileImage,
            progress = 0.4f,
        )
        NessieAttachmentPill("contract.pdf", detail = "88 KB", icon = NessieIconName.FileText, onRemove = noop)
    }
    Specimen("NessieMediaPlayer", "A voice note, a call or a video that plays where it stands.") {
        val audio = NessieMediaKind.Audio
        val video = NessieMediaKind.Video
        val ready = NessieMediaPhase.Ready
        MediaSpecimen("Voice message", audio, NessieMediaState(ready, isPlaying = true, position = 12.0, length = 65.0))
        MediaSpecimen("Call with Brightwater", audio, NessieMediaState(NessieMediaPhase.Loading))
        MediaSpecimen(
            "Voice message", audio, NessieMediaState(NessieMediaPhase.Failed("Couldn’t play this recording.")),
        )
        MediaSpecimen(
            "site-visit.mp4", video,
            NessieMediaState(ready, position = 48.0, length = 192.0, speed = 1.5f, isMuted = true),
        )
        MediaSpecimen("walkthrough.mov", video, NessieMediaState())
    }
}

/** Stays up for the length of a look at the page. */
private val archived = NessieToast("Ticket archived", actionTitle = "Undo", seconds = 3600)

private const val PAGES = 7

@Composable
internal fun StatesPage() {
    Specimen("NessieEmptyState", "What would be here, and the way to add the first one.") {
        NessieEmptyState(
            "No tickets yet",
            message = "Tickets you create or are assigned to appear here.",
            icon = NessieIconName.Inbox,
        ) {
            NessieButton("New ticket", noop, icon = NessieIconName.Plus, variant = NessieButtonVariant.Primary)
        }
        NessieEmptyState("Nothing matches “invoice”", icon = NessieIconName.Search)
    }
    Specimen("NessieErrorState", "A sentence and a way to try again. Never a code.", bleeds = true) {
        NessieErrorState(
            "We couldn’t load your tickets. Check your connection.",
            title = "Can’t reach Nessie",
            onRetry = noop,
        )
        NessieErrorState("Couldn’t load more.", layout = NessieStateLayout.Inline, onRetry = noop)
    }
    Specimen("NessieSpinner", "Work of unknown length.") {
        NessieSpinner()
        NessieSpinner(label = "Waiting for a reply")
    }
    Specimen(
        "NessieSkeleton",
        "The shape of what is loading, so nothing moves when it lands.",
        bleeds = true,
    ) {
        NessieSkeleton(variant = NessieSkeletonVariant.List, count = 3)
        NessieSkeleton(variant = NessieSkeletonVariant.Detail, count = 2)
        NessieSkeleton(variant = NessieSkeletonVariant.Cards, count = 1)
    }
    Specimen(
        "NessieLoadMore",
        "The last row of a list that loads in pages. Nothing loads by scroll.",
        bleeds = true,
    ) {
        NessieLoadMore(NessiePagingState.More, noop)
        NessieLoadMore(NessiePagingState.More, noop, title = "Earlier messages")
        NessieLoadMore(NessiePagingState.Loading, noop)
        NessieLoadMore(NessiePagingState.Failed("Couldn’t load more."), noop)
    }
    Specimen("NessiePager", "A list read one page at a time.") {
        NessiePager(1, hasNext = true, onPrevious = noop, onNext = noop, pageCount = PAGES)
        NessiePager(2, hasNext = true, onPrevious = noop, onNext = noop, pageCount = PAGES)
        NessiePager(PAGES, hasNext = false, onPrevious = noop, onNext = noop, pageCount = PAGES)
        NessiePager(3, hasNext = true, onPrevious = noop, onNext = noop)
    }
    Specimen("NessieSaveStatus", "Forms save as they change. This line replaces a Save button.") {
        NessieSaveStatus(NessieSaveState.Saving)
        NessieSaveStatus(NessieSaveState.Saved)
        NessieSaveStatus(NessieSaveState.Failed, onRetry = noop)
    }
    Specimen(
        "NessieToastHost",
        "A passing confirmation, with at most one action to take it back.",
        bleeds = true,
    ) {
        Frame(120.dp) {
            Box(Modifier.weight(1f).fillMaxWidth()) {
                Column { FramePlaceholder() }
                NessieToastHost(archived, noop, Modifier.align(Alignment.BottomCenter))
            }
        }
    }
}
