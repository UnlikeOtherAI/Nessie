import SwiftUI

/// What the canvas says while an email is edited, in the reader's language.
public struct NessieEmailLabels {
  public var add: String
  public var addAbove: String
  public var addBelow: String
  public var empty: String
  /// What a type of block is called.
  public var name: (String) -> String

  public init(
    add: String, addAbove: String, addBelow: String, empty: String, name: @escaping (String) -> String
  ) {
    self.add = add
    self.addAbove = addAbove
    self.addBelow = addBelow
    self.empty = empty
    self.name = name
  }
}

/// Something a person can do to a block without dragging it: a screen reader offers these on the block.
public struct NessieEmailAction: Identifiable {
  public var id: String { label }
  public let label: String
  public let run: () -> Void

  public init(_ label: String, run: @escaping () -> Void) {
    self.label = label
    self.run = run
  }
}

/// Makes the canvas editable. The host owns the document: the canvas reports what a person did and draws what the
/// host makes of it.
public struct NessieEmailEditor {
  public var selection: String?
  public var labels: NessieEmailLabels
  public var onSelect: (String?) -> Void
  public var onAdd: (NessieEmailPlace) -> Void
  /// The place is counted in the email as it is now, the moved block still in it.
  public var onMove: (String, NessieEmailPlace) -> Void
  /// Block, field, words.
  public var onType: (String, String, String) -> Void
  public var actions: (String) -> [NessieEmailAction]
  /// The host's own rich text field for a block, drawn where its words are; without it they are not typed in place.
  public var richText: ((String) -> AnyView)?

  public init(
    selection: String?, labels: NessieEmailLabels, onSelect: @escaping (String?) -> Void,
    onAdd: @escaping (NessieEmailPlace) -> Void, onMove: @escaping (String, NessieEmailPlace) -> Void,
    onType: @escaping (String, String, String) -> Void,
    actions: @escaping (String) -> [NessieEmailAction] = { _ in [] },
    richText: ((String) -> AnyView)? = nil
  ) {
    self.selection = selection
    self.labels = labels
    self.onSelect = onSelect
    self.onAdd = onAdd
    self.onMove = onMove
    self.onType = onType
    self.actions = actions
    self.richText = richText
  }
}

private struct EmailEditingKey: EnvironmentKey {
  static var defaultValue: NessieEmailEditor? { nil }
}

/// The block being drawn, and what a screen reader calls it.
struct EmailBlockRef: Equatable {
  var id = ""
  var name = ""
}

private struct EmailBlockKey: EnvironmentKey {
  static let defaultValue = EmailBlockRef()
}

private struct EmailInsideKey: EnvironmentKey {
  static let defaultValue: [String] = []
}

extension EnvironmentValues {
  var emailEditing: NessieEmailEditor? {
    get { self[EmailEditingKey.self] }
    set { self[EmailEditingKey.self] = newValue }
  }

  var emailBlock: EmailBlockRef {
    get { self[EmailBlockKey.self] }
    set { self[EmailBlockKey.self] = newValue }
  }

  /// The blocks around the one being drawn.
  var emailInside: [String] {
    get { self[EmailInsideKey.self] }
    set { self[EmailInsideKey.self] = newValue }
  }
}

/// Words typed where they are read. The field keeps what is typed; the document's words replace it only when they
/// change from elsewhere, so a redraw never moves the cursor.
struct EmailField: View {
  let text: String
  let edit: NessieEmailEdit
  let block: EmailBlockRef
  let editing: NessieEmailEditor
  @State private var typing: EmailTyping?
  @FocusState private var focused: Bool

  var body: some View {
    TextField("", text: Binding(get: { typing?.words ?? text }, set: type), axis: .vertical)
      .textFieldStyle(.plain)
      .accessibilityLabel(block.name)
      .focused($focused)
      .submitLabel(.done)
      .onChange(of: text) { _, next in typing = (typing ?? EmailTyping(words: text)).heard(next) }
  }

  private func type(_ next: String) {
    // Return ends a heading or a button's words; neither holds a second line.
    let ended = next.contains("\n")
    let words = String(next.replacingOccurrences(of: "\n", with: ended && next.hasSuffix("\n") ? "" : " ")
      .prefix(edit.limit))
    if ended { focused = false }
    let before = typing ?? EmailTyping(words: text)
    guard words != before.words else { return }
    typing = before.typed(words)
    editing.onType(block.id, edit.field, words)
  }
}

/// Where the blocks and the places that hold them are, gathered while the email is laid out.
struct EmailFrames: PreferenceKey {
  struct Value: Equatable {
    var slots: [String: EmailSlotFrame] = [:]
    /// Keyed by block: its place, its index there and its frame.
    var blocks: [String: Block] = [:]
  }

  struct Block: Equatable {
    var place: NessieEmailPlace
    var frame: CGRect
  }

  static var defaultValue: Value { Value() }

  static func reduce(value: inout Value, nextValue: () -> Value) {
    let next = nextValue()
    value.slots.merge(next.slots) { _, new in new }
    value.blocks.merge(next.blocks) { _, new in new }
  }
}

extension EmailFrames.Value {
  var laidOut: [EmailSlotFrame] {
    slots.values.map { slot in
      var slot = slot
      slot.blocks = blocks.values.filter { $0.place.slot == slot.id }.sorted { $0.place.index < $1.place.index }
        .map(\.frame)
      return slot
    }
  }
}

let emailSpace = "nessie.email"

/// Follows a block over the canvas and hands the host the place it was let go in.
struct EmailDrop: DropDelegate {
  let frames: EmailFrames.Value
  @Binding var dragging: NessieEmailBlock?
  @Binding var place: NessieEmailPlace?
  let onMove: (String, NessieEmailPlace) -> Void

  func validateDrop(info: DropInfo) -> Bool { dragging != nil }

  func dropUpdated(info: DropInfo) -> DropProposal? {
    guard let dragging else { return DropProposal(operation: .forbidden) }
    place = emailDropPlace(info.location, block: dragging.id, type: dragging.type, slots: frames.laidOut)
    return DropProposal(operation: place == nil ? .forbidden : .move)
  }

  func dropExited(info: DropInfo) { place = nil }

  func performDrop(info: DropInfo) -> Bool {
    defer {
      dragging = nil
      place = nil
    }
    guard let dragging, let place else { return false }
    onMove(dragging.id, place)
    return true
  }
}
