import NessieUI
import SwiftUI

/// The project's custom fields on a ticket, in the order the project keeps them. Nothing is drawn
/// when the project defines none: an empty heading names no decision.
struct TicketCustomFields: View {
  @ObservedObject var store: TicketStore

  var body: some View {
    let ordered = store.fields.sorted { (ticketsNumber($0["position"]) ?? 0) < (ticketsNumber($1["position"]) ?? 0) }
    ForEach(ordered, id: \.id) { field in
      TicketCustomField(store: store, definition: field).id(field.id)
    }
    if !ordered.isEmpty, store.editable, store.onOpenRoute != nil {
      NessieLink(ticketsText("taskFields.manage")) {
        store.onOpenRoute?(ProjectsRoute.project(store.projectID, tab: "settings") + "?section=fields")
      }
      .nessiePageMargin()
    }
  }
}

/// One control per field type, as the web draws them (`TaskFieldControl`). Typed words save when the
/// field is left; a choice saves as it is made.
private struct TicketCustomField: View {
  @ObservedObject var store: TicketStore
  let definition: ChatValue

  @State private var typed = ""
  @State private var choosing = false
  @State private var chosen: Set<String> = []
  @State private var invalid = false
  /// The field was left while another change was being sent; its words go as soon as that ends.
  @State private var waiting = false
  @FocusState private var focused: Bool

  private var kind: String { definition["type"].text }
  private var name: String { definition["name"].text }
  private var value: ChatValue { store.held["fieldValues"][definition.id] }
  private var editable: Bool { store.editable && !store.writing }

  /// The options offered: those not retired, then a retired one the ticket still wears.
  private var offered: [ChatValue] {
    let all = definition["options"].items
    let live = all.filter { $0["retiredAt"].text.isEmpty }
    let worn = kind == "select" ? [value.text] : value.items.map(\.text)
    return live + all.filter { worn.contains($0.id) && !$0["retiredAt"].text.isEmpty }
  }

  /// What a number shows: a whole one without a fraction, as it was typed.
  private func shownText(_ value: ChatValue) -> String {
    if let number = ticketsNumber(value) {
      return number == number.rounded() ? (Int(exactly: number).map(String.init) ?? String(number)) : String(number)
    }
    return value.text
  }

  var body: some View {
    Group {
      switch kind {
      case "number": typedField(keyboard: .decimalPad, placeholder: "")
      case "url": typedField(keyboard: .URL, placeholder: "https://")
      case "date": dateField
      case "select": selectField
      case "multi_select": manyField
      case "user": userField
      default: typedField(keyboard: .default, placeholder: "")
      }
    }
    .onAppear { typed = shownText(store.typedFields[definition.id] ?? value) }
    .onChange(of: value) { _, next in
      // What the server holds replaces the words only while nobody is typing them.
      if !focused, store.typedFields[definition.id] == nil { typed = shownText(next) }
    }
  }

  private func typedField(keyboard: UIKeyboardType, placeholder: String) -> some View {
    NessieFormField(name, error: invalid ? projectsText("common.forms.actionFailed") : nil) {
      NessieTextField(placeholder, text: $typed, hasError: invalid)
        .keyboardType(keyboard)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .focused($focused)
        .onSubmit(commit)
        .disabled(!editable)
        .accessibilityLabel(name)
        .onChange(of: typed) { _, _ in
          invalid = false
          if focused { store.type(parsed, into: definition.id) }
        }
        .onChange(of: focused) { _, isFocused in if !isFocused { commit() } }
        .onChange(of: editable) { _, isEditable in
          if isEditable, waiting { commit() }
        }
    }
    .nessiePageMargin()
  }

  /// What the words stand for: `.null` clears the field; nil for a number that is not one.
  private var parsed: ChatValue? {
    if typed.isEmpty { return .null }
    guard kind == "number" else { return .string(typed) }
    let number = Double(typed.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: "."))
    return number.flatMap { $0.isFinite ? .number($0) : nil }
  }

  /// The typed words go now. A number that is not one is kept and not sent.
  private func commit() {
    waiting = !editable
    guard editable else { return }
    guard let next = parsed else {
      invalid = true
      return
    }
    // A new ticket's draft has them already, and what was sent once is not sent again.
    guard store.typedFields[definition.id] != nil else { return }
    Task { await store.setField(definition.id, to: next) }
  }

  private var dateField: some View {
    TicketDayRow(
      name: name, day: value.text, editable: editable
    ) { store.dateChanged(definition.id, $0) }
  }

  private var selectField: some View {
    NessieFormField(name) {
      if offered.isEmpty {
        NessieListRow(ticketsText("taskFields.noOptions"))
      } else {
        NessieSelect(ticketsText("taskFields.noOptions"), selection: Binding(
          get: { value.text.isEmpty ? nil : value.text },
          set: { next in
            Task { await store.setField(definition.id, to: next.flatMap { $0.isEmpty ? nil : .string($0) }) }
          }),
          options: [NessieOption("", "—")] + offered.map { NessieOption($0.id, $0.label) })
          .disabled(!editable)
      }
    }
    .nessiePageMargin()
  }

  private var manyField: some View {
    let worn = offered.filter { value.items.map(\.text).contains($0.id) }
    return NessieSection {
      NessieListRow(name, accessory: .chevron) {
        chosen = Set(worn.map(\.id))
        choosing = true
      }
      .disabled(!editable)
      if !worn.isEmpty {
        NessieChipStrip {
          ForEach(worn, id: \.id) { option in
            NessieChip(option.label, onRemove: editable ? {
              let kept = value.items.filter { $0.text != option.id }
              Task { await store.setField(definition.id, to: .array(kept)) }
            } : nil)
          }
        }
      }
    }
    .nessieSheet(name, isPresented: $choosing, size: .medium,
                 confirm: NessieSheetAction(ticketsText("taskDescription.done"), disabled: store.writing) {
                   choosing = false
                   Task { await store.setField(definition.id, to: .array(chosen.map { .string($0) })) }
                 }) {
      TicketOptionSheet(options: offered, chosen: $chosen, emptyTitle: ticketsText("taskFields.noOptions")) { option in
        TicketOptionMark(option: option)
      }
    }
  }

  private var userField: some View {
    NessieFormField(name) {
      NessieSelect(ticketsText("taskFields.unassigned"), selection: Binding(
        get: { value.text.isEmpty ? nil : value.text },
        set: { next in
          Task { await store.setField(definition.id, to: next.flatMap { $0.isEmpty ? nil : .string($0) }) }
        }),
        options: [NessieOption("", ticketsText("taskFields.unassigned"))]
          + store.people.map { NessieOption($0.id, $0.label.isEmpty ? $0.id : $0.label) })
        .disabled(!editable)
    }
    .nessiePageMargin()
  }
}
