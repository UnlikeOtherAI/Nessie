import NessieUI
import SwiftUI

struct ContainersPage: View {
  @State private var open = true
  @State private var closed = false

  var body: some View {
    Specimen("NessieCard · NessieCardHeader · NessieInset", "One self-contained thing. A card never holds a card.") {
      NessieCard {
        NessieCardHeader("Send the renewal reminder?", eyebrow: "Approval", status: "Waiting", tone: .warning)
        Text("Billing agent wants to email 14 customers whose plans renew this week.")
          .nessieText(.label, .inkMuted)
        NessieInset {
          Text("Hi {first name}, your plan renews on Friday…").nessieText(.label, .ink)
        }
        NessieButtonRow {
          NessieButton("Approve", variant: .primary, size: .compact) {}
          NessieButton("Decline", size: .compact) {}
        }
      }
    }
    Specimen("NessieNotice", "Something the reader needs to know here, with what to do about it.") {
      NessieNotice("Your trial ends in 3 days.", tone: .info)
      NessieNotice("Changes are live for everyone in the team.", title: "Published", tone: .success, onDismiss: {})
      NessieNotice("This mailbox has not synced since Tuesday.", title: "Reconnect needed", tone: .warning) {
        NessieButton("Reconnect", variant: .tinted, size: .compact) {}
      }
      NessieNotice("We couldn’t reach the payment provider. Nothing was charged.", tone: .danger) {
        NessieButton("Try again", size: .compact) {}
      }
      NessieNotice("Only owners can change this.", tone: .neutral)
    }
    Specimen("NessieDisclosure", "Detail most readers skip.", bleeds: true) {
      NessieDisclosure("Advanced", detail: "Timeouts and retries", isExpanded: $open) {
        NessieValueRow("Timeout", value: "30 s")
        NessieValueRow("Retries", value: "3")
      }
      NessieDisclosure("Raw response", isExpanded: $closed) { NessieCodeBlock("{}") }
    }
    Specimen("NessieStatTile · NessieStatGrid", "A number someone acts on. Not decoration.") {
      NessieStatGrid {
        NessieStatTile("Open tickets", value: "42", caption: "6 due today")
        NessieStatTile("Overdue", value: "5", caption: "Oldest 9 days", tone: .danger)
        NessieStatTile("Cash", value: "£18.4k", caption: "+£2.1k this week", tone: .success)
        NessieStatTile("Awaiting approval", value: "3", tone: .warning)
      }
    }
    Specimen("NessieProgressBar", "Work of known length.") {
      NessieProgressBar(value: 0.35, label: "Importing contacts, 350 of 1,000")
      NessieProgressBar(value: 1, label: "Import finished", tone: .success)
      NessieProgressBar(value: 0.6, label: "Storage almost full", tone: .warning)
    }
    Specimen("NessieStepList", "The steps of a setup or a run, each saying where it stands.") {
      NessieStepList([
        NessieStep("Connect the mailbox", detail: "ana@brightwater.example", state: .done),
        NessieStep("Choose who can see it", state: .current),
        NessieStep("Send a test message", state: .pending),
        NessieStep("Verify the domain", detail: "The DNS record was not found.", state: .failed)
      ])
    }
    Specimen("NessieTimelineItem", "What happened, newest first or oldest first, never mixed.") {
      VStack(alignment: .leading, spacing: NessieSpace.s0) {
        NessieTimelineItem("Ana moved this to Review", meta: "Today 09:41", tone: .accent)
        NessieTimelineItem("Billing agent attached an invoice", meta: "Yesterday", tone: .neutral) {
          NessieAttachmentPill(name: "INV-20418.pdf", detail: "212 KB", icon: .fileText, action: {})
        }
        NessieTimelineItem("Ticket created", meta: "2 Dec", tone: .success, isLast: true)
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
      NessieAttachmentPill(name: "Q4-forecast.xlsx", detail: "1.2 MB", icon: .fileSpreadsheet, action: {})
      NessieAttachmentPill(name: "site-photo.jpg", detail: "Uploading…", icon: .fileImage, progress: 0.4)
      NessieAttachmentPill(name: "contract.pdf", detail: "88 KB", icon: .fileText, onRemove: {})
    }
    Specimen("NessieMediaPlayer", "A voice note, a call or a video that plays where it stands.") {
      MediaSpecimen(
        title: "Voice message", kind: .audio,
        state: NessieMediaState(phase: .ready, isPlaying: true, position: 12, length: 65))
      MediaSpecimen(title: "Call with Brightwater", kind: .audio, state: NessieMediaState(phase: .loading))
      MediaSpecimen(
        title: "Voice message", kind: .audio, state: NessieMediaState(phase: .failed("Couldn’t play this recording.")))
      MediaSpecimen(
        title: "site-visit.mp4", kind: .video,
        state: NessieMediaState(phase: .ready, position: 48, length: 192, speed: 1.5, isMuted: true))
      MediaSpecimen(title: "walkthrough.mov", kind: .video, state: NessieMediaState())
    }
  }
}

struct StatesPage: View {
  @State private var toast: NessieToast? = NessieToast("Ticket archived", actionTitle: "Undo", duration: 3600)

  var body: some View {
    Specimen("NessieEmptyState", "What would be here, and the way to add the first one.") {
      NessieEmptyState("No tickets yet", message: "Tickets you create or are assigned to appear here.", icon: .inbox) {
        NessieButton("New ticket", icon: .plus, variant: .primary) {}
      }
      NessieEmptyState("Nothing matches “invoice”", icon: .search)
    }
    Specimen("NessieErrorState", "A sentence and a way to try again. Never a code.", bleeds: true) {
      NessieErrorState("We couldn’t load your tickets. Check your connection.", title: "Can’t reach Nessie") {}
      NessieErrorState("Couldn’t load more.", layout: .inline) {}
    }
    Specimen("NessieSpinner", "Work of unknown length.") {
      NessieSpinner()
      NessieSpinner("Waiting for a reply")
    }
    Specimen("NessieSkeleton", "The shape of what is loading, so nothing moves when it lands.", bleeds: true) {
      NessieSkeleton(.list, count: 3)
      NessieSkeleton(.detail, count: 2)
      NessieSkeleton(.cards, count: 1)
    }
    Specimen("NessieLoadMore", "The last row of a list that loads in pages. Nothing loads by scroll.", bleeds: true) {
      NessieLoadMore(.more) {}
      NessieLoadMore(.more, title: "Earlier messages") {}
      NessieLoadMore(.loading) {}
      NessieLoadMore(.failed("Couldn’t load more.")) {}
    }
    Specimen("NessiePager", "A list read one page at a time.") {
      NessiePager(page: 1, pageCount: 7, hasNext: true, onPrevious: {}, onNext: {})
      NessiePager(page: 2, pageCount: 7, hasNext: true, onPrevious: {}, onNext: {})
      NessiePager(page: 7, pageCount: 7, hasNext: false, onPrevious: {}, onNext: {})
      NessiePager(page: 3, hasNext: true, onPrevious: {}, onNext: {})
    }
    Specimen("NessieSaveStatus", "Forms save as they change. This line replaces a Save button.") {
      NessieSaveStatus(.saving)
      NessieSaveStatus(.saved)
      NessieSaveStatus(.failed) {}
    }
    Specimen("NessieToast · nessieToast", "A passing confirmation, with at most one action to take it back.") {
      Frame(height: 120) {
        Text("Screen content").nessieText(.label, .inkSubtle).padding(NessieSpace.s16)
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
          .nessieToast($toast)
      }
      .padding(.horizontal, -NessieSpace.s16)
    }
  }
}
