import NessieUI
import SwiftUI

struct ListsPage: View {
  @State private var notify = true
  @State private var digest = false
  @State private var locked = true
  @State private var plan = "team"
  @State private var days: Set<String> = ["mon", "wed"]
  @State private var expanded = true

  var body: some View {
    Specimen("NessieSection · grouped", "Rows on a card. For settings, forms and details.", bleeds: true) {
      NessieSection("Account", footer: "A footer explains what the group does, in a sentence.") {
        NessieListRow("Profile", leading: .icon(.person), accessory: .chevron) {}
        NessieListRow("Language", leading: .icon(.globe), accessory: .value("English")) {}
        NessieListRow("Sign out", leading: .icon(.signOut, tone: .danger), destructive: true) {}
      }
      .padding(.vertical, NessieSpace.s8)
      .background(Color.clear)
    }
    Specimen("NessieSection · plain", "Rows edge to edge. For a page that is one list.", bleeds: true) {
      NessieSection("Today", style: .plain) {
        NessieListRow(
          "Ana Novak", subtitle: "Can we move the review to Thursday? I’m out on Wednesday.",
          meta: "09:41", leading: .avatar(NessieAvatar(name: "Ana Novak")), isEmphasized: true
        ) {}
        NessieListRow(
          "Billing agent", subtitle: "Three invoices are ready for approval.", meta: "08:12",
          leading: .avatar(NessieAvatar(name: "Billing agent", icon: .bot, shape: .tile)), accessory: .badge(3)
        ) {}
      }
    }
    Specimen("NessieListRow", "One row for every list: leading mark, two lines, meta, accessory.", bleeds: true) {
      NessieSection(style: .plain) {
        NessieListRow("Title only") {}
        NessieListRow("With a second line", subtitle: "The second line wraps to two lines and then stops.") {}
        NessieListRow("Unread", subtitle: "A dot marks it.", meta: "Mon", leading: .dot(.accent), isEmphasized: true) {}
        NessieListRow("Icon and chevron", leading: .icon(.folder), accessory: .chevron) {}
        NessieListRow("Status pill", leading: .icon(.computer), accessory: .pill("Online", tone: .success)) {}
        NessieListRow("Chosen", accessory: .check, isSelected: true) {}
        NessieListRow("Not tappable", subtitle: "No action: the row is information.")
        NessieListRow(
          "With a stage", subtitle: "Named under the text, in its own colour.",
          stageTag: NessieStageTag("Prospect", stage: NessieStage(face: .smilePlus, tone: .info))) {}
      }
    }
    Specimen("NessieSectionHeader", "With a count, a trailing action, or collapsible.", bleeds: true) {
      NessieSectionHeader("Members", count: 12) { NessieLink("Invite") {} }
      NessieSectionHeader("Archived", count: 3, isExpanded: $expanded)
    }
    Specimen("NessieValueRow", "A fact: a label and its value.", bleeds: true) {
      NessieSection(style: .plain) {
        NessieValueRow("Customer", value: "Brightwater Ltd")
        NessieValueRow("Reference", value: "INV-20418", isMonospaced: true)
        NessieValueRow("Status", value: "Overdue by 6 days", tone: .danger)
      }
    }
    Specimen("NessieSwitchRow", "Changes at once and saves itself. Says why when it cannot be changed.", bleeds: true) {
      NessieSection(style: .plain) {
        NessieSwitchRow("Mentions", detail: "When someone mentions you.", icon: .notifications, isOn: $notify)
        NessieSwitchRow("Weekly digest", isOn: $digest, isBusy: true)
        NessieSwitchRow("Two-step sign-in", isOn: $locked, lockedReason: "Required by your organisation.")
      }
    }
    Specimen("NessiePictureGrid · NessiePictureTile", "Pictures to choose from.") {
      NessiePictureGrid {
        NessiePictureTile("Harbour", picture: .ready(Image(systemName: "photo")), isSelected: true) {}
        NessiePictureTile("Workshop", picture: .loading) {}
        NessiePictureTile("Old logo", picture: .failed) {}
      }
    }
    Specimen("NessieChoiceRow", "One of several, or any number of several.", bleeds: true) {
      NessieSection("One", style: .plain) {
        NessieChoiceRow("Personal", detail: "Only you.", isSelected: plan == "personal") { plan = "personal" }
        NessieChoiceRow("Team", detail: "Everyone in this team.", isSelected: plan == "team") { plan = "team" }
        NessieChoiceRow(
          "Organisation", detail: "Every team.", isSelected: false, lockedReason: "Only an owner can share this far."
        ) {}
        NessieChoiceRow(
          "Serif", detail: "A sample in its own font.", isSelected: plan == "serif",
          titleFont: .system(.body, design: .serif)
        ) { plan = "serif" }
      }
      NessieSection("Several", style: .plain) {
        ForEach(["mon", "tue", "wed"], id: \.self) { day in
          NessieChoiceRow(day.capitalized, kind: .multiple, isSelected: days.contains(day)) {
            if days.contains(day) { days.remove(day) } else { days.insert(day) }
          }
        }
      }
    }
    Specimen("NessieRowLayout · NessieSelectionMark", "The bones of a row, for one no other row fits.", bleeds: true) {
      NessieSection(style: .plain) {
        NessieRowLayout {
          NessieSelectionMark(.multiple, isOn: false, isMixed: true)
        } content: {
          Text("Select all").nessieText(.body, .ink)
        } trailing: {
          NessiePill("3 of 8")
        }
        NessieRowLayout {
          NessieSelectionMark(.single, isOn: true)
        } content: {
          Text("Chosen").nessieText(.body, .ink)
        } trailing: {
          NessieSelectionMark(.multiple, isOn: true)
        }
      }
    }
    Specimen("NessieDataRow", "A record on a phone: what a table row becomes.", bleeds: true) {
      NessieSection(style: .plain) {
        NessieDataRow(
          "Brightwater Ltd", subtitle: "INV-20418 · due 12 Dec", amount: "£4,120.00", status: "Overdue",
          statusTone: .danger
        ) {}
        NessieDataRow(
          "Northwind Trading", subtitle: "INV-20431", amount: "£980.50", status: "Paid", statusTone: .success,
          cells: [NessieDataCell("Issued", "2 Dec"), NessieDataCell("Paid", "9 Dec"), NessieDataCell("Method", "Bank")]
        ) {}
      }
    }
  }
}
