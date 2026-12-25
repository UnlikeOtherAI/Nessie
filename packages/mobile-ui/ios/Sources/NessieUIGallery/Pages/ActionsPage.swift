import NessieUI
import SwiftUI

struct ActionsPage: View {
  private var menu: [[NessieMenuItem]] {
    [
      [NessieMenuItem("Rename", icon: .pencil) {}, NessieMenuItem("Share", icon: .share) {}],
      [NessieMenuItem("Delete", icon: .trash, destructive: true) {}]
    ]
  }

  var body: some View {
    Specimen("NessieButton", "primary: the one action a screen is for. One per screen or sheet.") {
      Flow {
        NessieButton("Primary", variant: .primary) {}
        NessieButton("Secondary") {}
        NessieButton("Tinted", variant: .tinted) {}
        NessieButton("Plain", variant: .plain) {}
      }
      Flow {
        NessieButton("Compact", variant: .primary, size: .compact) {}
        NessieButton("Compact", size: .compact) {}
        NessieButton("Compact", variant: .tinted, size: .compact) {}
        NessieButton("Compact", variant: .plain, size: .compact) {}
      }
      Flow {
        NessieButton("Add ticket", icon: .plus, variant: .primary) {}
        NessieButton("Saving", variant: .primary, isLoading: true) {}
        NessieButton("Disabled", variant: .primary) {}.disabled(true)
        NessieButton("Disabled") {}.disabled(true)
      }
      Flow {
        NessieButton("Delete", variant: .primary, destructive: true) {}
        NessieButton("Delete", destructive: true) {}
        NessieButton("Remove", variant: .tinted, destructive: true) {}
        NessieButton("Remove", variant: .plain, destructive: true) {}
      }
      NessieButton("Full width", variant: .primary, fullWidth: true) {}
    }
    Specimen("NessieButtonRow", "The action that goes ahead first. Stacks when it does not fit.") {
      NessieButtonRow {
        NessieButton("Approve", variant: .primary) {}
        NessieButton("Ask for changes") {}
        NessieButton("Decline", variant: .plain, destructive: true) {}
      }
    }
    Specimen("NessieLink", "A text action inside running content.") {
      Flow {
        NessieLink("Show all") {}
        NessieLink("Open in browser", icon: .externalLink) {}
        NessieLink("Remove access", destructive: true) {}
      }
    }
    Specimen("NessieIconButton", "Always has a spoken label and a full touch target.") {
      Flow {
        NessieIconButton(.search, label: "Search") {}
        NessieIconButton(.notifications, label: "Notifications", badge: 3) {}
        NessieIconButton(.plus, label: "Add", variant: .tinted) {}
        NessieIconButton(.send, label: "Send", variant: .filled) {}
        NessieIconButton(.close, label: "Close", variant: .tinted, size: .compact) {}
        NessieIconButton(.filter, label: "Filter") {}.disabled(true)
      }
    }
    Specimen("NessieFAB", "The floating action of a list. One per screen, bottom trailing.") {
      Flow {
        NessieFAB(.pencil, label: "New message") {}
        NessieFAB(.plus, label: "New ticket", title: "New ticket") {}
      }
      .padding(.vertical, NessieSpace.s8)
    }
    Specimen("NessieMenu · NessieMoreButton", "The system menu. Destructive items last, in their own section.") {
      Flow {
        NessieMenu(sections: menu) { NessieButton("Actions", icon: .chevronDown) {}.allowsHitTesting(false) }
        NessieMoreButton(sections: menu)
      }
    }
  }
}

struct MarksPage: View {
  @State private var filter = "open"

  var body: some View {
    Specimen("NessiePill", "A status in a word. The tone carries the meaning; a screen never picks the colour.") {
      Flow {
        ForEach(NessieTone.allCases, id: \.self) { tone in NessiePill(tone.rawValue.capitalized, tone: tone) }
      }
      Flow {
        NessiePill("Running", tone: .info, icon: .loader)
        NessiePill("Done", tone: .success, icon: .check)
        NessiePill("Agent", outlined: true)
        NessiePill("Overdue", tone: .danger, outlined: true)
      }
    }
    Specimen("NessieBrandMark", "A service's, network's or maker's own mark, drawn by name.") { BrandMarkSample() }
    Specimen("NessieStageMark", "A stage's face or icon in its own colour, alone, in a pill and as people.") {
      StageMarkSample()
    }
    Specimen("NessieBadge · NessieDot", "A count, or the fact that there is something.") {
      Flow {
        NessieBadge(3)
        NessieBadge(42, tone: .danger)
        NessieBadge(120)
        NessieBadge(7, tone: .neutral)
        NessieDot(.accent, label: "Unread")
        NessieDot(.success, label: "Online")
        NessieDot(.warning, label: "Away")
        NessieDot(.danger, label: "Failed")
      }
    }
    Specimen("NessieChip · NessieChipStrip", "Filters above a list; tokens in a field.", bleeds: true) {
      NessieChipStrip {
        NessieChip("Open", isSelected: filter == "open", count: 12) { filter = "open" }
        NessieChip("Mine", icon: .person, isSelected: filter == "mine") { filter = "mine" }
        NessieChip("Waiting", isSelected: filter == "waiting", count: 4) { filter = "waiting" }
        NessieChip("Closed", isSelected: filter == "closed") { filter = "closed" }
      }
      NessieChipStrip {
        NessieChip("ana@example.com", onRemove: {})
        NessieChip("Design", icon: .folder, onRemove: {})
        NessieChip("Read only")
      }
    }
    Specimen("NessieAvatar", "Initials and a colour from the name until a picture arrives.") {
      Flow {
        NessieAvatar(name: "Ana Novak", size: .xs)
        NessieAvatar(name: "Ben Okoro", size: .sm)
        NessieAvatar(name: "Chen Li", size: .md, presence: .online)
        NessieAvatar(name: "Dana Petrova", size: .lg, presence: .away)
        NessieAvatar(name: "Eli Stone", size: .xl, presence: .unavailable)
      }
      Flow {
        NessieAvatar(name: "Research agent", icon: .bot, size: .lg, shape: .tile)
        NessieAvatar(name: "Billing", icon: .folder, size: .lg, shape: .tile)
        NessieAvatar(name: "Nessie", size: .lg, shape: .tile, presence: .offline)
      }
    }
    Specimen("NessieAvatarStack") {
      NessieAvatarStack(names: ["Ana Novak", "Ben Okoro", "Chen Li", "Dana Petrova", "Eli Stone"], limit: 3)
    }
    Specimen("NessieDivider", bleeds: true) {
      NessieDivider()
      NessieDivider(inset: NessieSize.avatarMd + NessieSpace.s16 + NessieSpace.s12)
    }
  }
}
