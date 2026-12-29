import NessieUI
import SwiftUI

extension TicketStore {
  /// The labels the ticket wears, as its board names them.
  var heldLabels: [ChatValue] {
    if !isCreate { return held["labels"].items }
    return held["labelIds"].items.map { id in
      labels.first { $0.id == id.text }
        ?? .object(["id": id, "name": .string(ticketsText("taskLabels.unavailable"))])
    }
  }
}

/// The ticket's labels: those of its home board, each with its own colour. They are replaced as one
/// set when the sheet closes.
struct TicketLabelField: View {
  @ObservedObject var store: TicketStore
  @State private var choosing = false
  @State private var chosen: Set<String> = []

  private var worn: [ChatValue] { store.heldLabels }

  private func lockReason(_ label: ChatValue) -> String? {
    let mirror = store.held["externalLink"]
    guard !mirror["sourceId"].text.isEmpty, label["external"].yes else { return nil }
    let source = label["source"]
    let foreign = !source["sourceId"].text.isEmpty && source["sourceId"].text != mirror["sourceId"].text
    if foreign {
      // An old, incompatible assignment can be removed but not added again.
      if worn.contains(where: { $0.id == label.id }) { return nil }
    } else if mirror["writeMode"].text != "read_only" { return nil }
    let provider = ticketsProvider((foreign ? source : mirror)["provider"].text)
    return ticketsText("taskLabels.ownedBy", ["provider": provider])
  }

  var body: some View {
    NessieSection {
      NessieListRow(
        ticketsText("taskLabels.title"),
        subtitle: worn.isEmpty ? ticketsText("taskLabels.add") : nil,
        leading: .icon(.bookmark),
        accessory: .chevron
      ) {
        chosen = Set(worn.map(\.id))
        choosing = true
      }
      .disabled(!store.editable || store.writing || !store.labelsReady)
      if let manage = store.manageBoard("labels") {
        NessieListRow(ticketsText("taskLabels.manage"), leading: .icon(.settings), accessory: .chevron) {
          manage()
        }
      }
      if store.readFailed("labels") {
        NessieErrorState(ticketsText("taskLabels.loadError"), layout: .inline) {
          Task { await store.readBoardVocabulary() }
        }
      }
      if !worn.isEmpty {
        NessieChipStrip {
          ForEach(worn, id: \.id) { label in
            let record = store.labels.first { $0.id == label.id } ?? label
            let removable = store.editable && !store.writing && lockReason(record) == nil
            NessieChip(label["name"].text, onRemove: removable ? { remove(label.id) } : nil)
          }
        }
      }
    }
    .nessieSheet(
      ticketsText("taskLabels.title"), isPresented: $choosing, size: .large,
      confirm: NessieSheetAction(ticketsText("taskDescription.done"), disabled: store.writing || !store.editable) {
        choosing = false
        Task { await store.setLabels(Array(chosen)) }
      }
    ) {
      TicketOptionSheet(
        options: store.labels, chosen: $chosen, emptyTitle: projectsText("labelSettings.empty"),
        create: store.editable && store.labelsReady ? makeLabel : nil, refusal: store.refusal,
        lockReason: lockReason
      ) { label in
        TicketColourDot(hex: label["color"].text)
      }
    }
  }

  private func makeLabel(_ name: String) async -> String? {
    await store.createLabel(name)
  }

  private func remove(_ id: String) {
    Task { await store.setLabels(worn.map(\.id).filter { $0 != id }) }
  }
}

/// A search over a board's vocabulary with several choices, each kept until the sheet is closed.
/// `mark` draws what an option stands out by: a label's colour, a field option's tone.
struct TicketOptionSheet<Mark: View>: View {
  let options: [ChatValue]
  @Binding var chosen: Set<String>
  let emptyTitle: String
  /// Makes a new option with a typed name; its id once it exists, so it is worn at once.
  var create: ((String) async -> String?)? = nil
  /// What was refused while making one.
  var refusal: String? = nil
  var lockReason: ((ChatValue) -> String?)? = nil
  let mark: (ChatValue) -> Mark

  @State private var query = ""
  @State private var making = false

  private var needle: String { query.trimmingCharacters(in: .whitespaces) }
  private var searching: Bool { !needle.isEmpty }

  private var matches: [ChatValue] {
    guard searching else { return options }
    return options.filter { $0.label.localizedCaseInsensitiveContains(needle) }
  }

  /// A name nobody on the board wears yet can be made into one.
  private var offersCreate: Bool {
    guard searching, create != nil, !making else { return false }
    return !options.contains { $0.label.lowercased() == needle.lowercased() }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if options.isEmpty && create == nil && !searching {
        NessieEmptyState(emptyTitle, icon: .bookmark)
      } else {
        NessieSearchField(text: $query, placeholder: create == nil ? nil : ticketsText("taskLabels.add"))
          .nessiePageMargin()
        if let refusal { NessieNotice(refusal, tone: .danger).nessiePageMargin() }
        NessieSection {
          if offersCreate, let create {
            let name = needle
            NessieListRow(ticketsText("taskLabels.create", ["name": name]), leading: .icon(.plus, tone: .accent)) {
              making = true
              Task {
                if let id = await create(name) { chosen.insert(id) }
                making = false
              }
            }
          }
          ForEach(matches, id: \.id) { option in
            row(option)
          }
        }
      }
    }
  }

  private func row(_ option: ChatValue) -> some View {
    let on = chosen.contains(option.id)
    let reason = lockReason?(option)
    return Button {
      if on { chosen.remove(option.id) } else { chosen.insert(option.id) }
    } label: {
      NessieRowLayout {
        mark(option)
      } content: {
        VStack(alignment: .leading, spacing: NessieSpace.s4) {
          Text(option.label).nessieText(.body, .ink)
          if let reason { Text(reason).nessieText(.caption, .inkMuted) }
        }
      } trailing: {
        NessieSelectionMark(.multiple, isOn: on)
      }
      .contentShape(Rectangle())
    }
    .buttonStyle(.nessiePressable)
    .disabled(reason != nil)
    .accessibilityAddTraits(on ? .isSelected : [])
  }
}
/// The tone a field option wears, as the library's tones name it.
func ticketsTone(_ raw: String) -> NessieTone? {
  switch raw {
  case "accent": return .accent
  case "danger": return .danger
  case "info": return .info
  case "muted", "outline": return .neutral
  case "success": return .success
  case "warning": return .warning
  default: return nil
  }
}

/// One option of a choice field or of a multiple choice field, drawn with its tone.
struct TicketOptionMark: View {
  let option: ChatValue

  var body: some View {
    if let tone = ticketsTone(option["tone"].text) {
      NessieDot(tone)
    } else {
      TicketColourDot(hex: TicketColour.fallback)
    }
  }
}
