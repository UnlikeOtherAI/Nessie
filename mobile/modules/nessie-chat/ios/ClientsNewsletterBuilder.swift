import NessieUI
import SwiftUI

/// What the builder shows over the email, one at a time.
enum NewsletterSheet: Identifiable, Hashable {
  case settings, preview, start
  case add(NewsletterPlace)
  var id: Self { self }
}

/// Everything a person does to the blocks of an email. The canvas, the bar under it, the outline and a screen
/// reader's actions all come here, so each does the same thing.
@MainActor
struct NewsletterBuilder {
  let content: [ChatValue]
  @Binding var selection: String?
  @Binding var sheet: NewsletterSheet?
  /// The second value names what is being typed or set, so one burst of it is one step of undo.
  let change: ([ChatValue], String?) -> Void

  var selected: ChatValue? { selection.flatMap { NewsletterTree.find($0, in: content) } }

  func update(_ id: String, _ props: ChatValue) {
    if let next = NewsletterTree.update(id, props: props, in: content) { change(next, id) }
  }

  func add(_ block: ChatValue, at place: NewsletterPlace) {
    guard let next = NewsletterTree.insert(block, at: place, in: content) else { return }
    change(next, nil)
    selection = NewsletterTree.id(block)
  }

  func step(_ id: String, by step: Int) {
    if let next = NewsletterTree.step(id, by: step, in: content) { change(next, nil) }
  }

  func canStep(_ id: String, by step: Int) -> Bool { NewsletterTree.step(id, by: step, in: content) != nil }

  func open(_ id: String) {
    selection = id
    sheet = .settings
  }

  /// What the bar's menu holds, and with the two steps what a screen reader offers on the block itself.
  func menu(_ id: String) -> [[NessieMenuItem]] {
    let moves = NewsletterTree.inside(near: id, in: content).map { inside -> NessieMenuItem in
      let name = newsletterBlockName(inside.type) + (inside.column.map { " " + $0.formatted() } ?? "")
      let title = inside.isBelow ? "native.moveIntoBelow" : "native.moveIntoAbove"
      return NessieMenuItem(newsletterText(title, ["block": name])) { move(id, to: inside.place) }
    }
    let copy = NessieMenuItem(newsletterText("builder.actions.duplicate"), icon: .copy) {
      guard let next = NewsletterTree.duplicate(id, in: content) else { return }
      change(next.content, nil)
      selection = next.id
    }
    let remove = NessieMenuItem(newsletterText("builder.actions.remove"), icon: .trash, destructive: true) {
      guard let next = NewsletterTree.remove(id, in: content) else { return }
      change(next, nil)
      selection = nil
    }
    return [moves, [copy], [remove]].filter { !$0.isEmpty }
  }

  var editor: NessieEmailEditor {
    let labels = NessieEmailLabels(
      add: newsletterText("builder.addBlock"), addAbove: newsletterText("native.addAbove"),
      addBelow: newsletterText("native.addBelow"), empty: newsletterText("builder.emptyCanvasNarrow"),
      name: newsletterBlockName)
    return NessieEmailEditor(
      selection: selection, labels: labels,
      onSelect: { selection = $0 },
      onAdd: { sheet = .add(NewsletterPlace(slot: $0.slot, index: $0.index)) },
      onMove: { id, place in move(id, to: NewsletterPlace(slot: place.slot, index: place.index)) },
      onType: { id, field, words in
        guard let block = NewsletterTree.find(id, in: content) else { return }
        update(id, block["props"].changing(field, to: .string(words)))
      },
      actions: actions,
      richText: { id in AnyView(NewsletterTyping(builder: self, id: id)) })
  }

  private func move(_ id: String, to place: NewsletterPlace) {
    guard let next = NewsletterTree.move(id, to: place, in: content) else { return }
    change(next, nil)
    selection = id
  }

  private func actions(_ id: String) -> [NessieEmailAction] {
    guard let type = NewsletterTree.find(id, in: content)?["type"].text else { return [] }
    let edit = NessieEmailAction(newsletterText("builder.editBlock", ["block": newsletterBlockName(type)])) { open(id) }
    let steps = [(-1, "builder.moveUp"), (1, "builder.moveDown")].filter { canStep(id, by: $0.0) }
      .map { amount, title in NessieEmailAction(newsletterText(title)) { step(id, by: amount) } }
    return [edit] + steps + menu(id).flatMap { $0 }.map { NessieEmailAction($0.title, run: $0.action) }
  }
}

/// A block of formatted words, typed where it is read. On paper of its own: its writer's tools and words have the
/// app's look, whatever the colour behind them.
private struct NewsletterTyping: View {
  @Environment(\.nessiePalette) private var palette
  let builder: NewsletterBuilder
  let id: String

  var body: some View {
    let props = NewsletterTree.find(id, in: builder.content)?["props"] ?? .null
    NewsletterRichText(html: Binding(get: { props["html"].text }, set: {
      builder.update(id, props.changing("html", to: .string($0)))
    }))
    .padding(NessieSpace.s8)
    .background(palette.surface, in: RoundedRectangle(cornerRadius: NessieRadius.sm))
  }
}

/// Undo and redo, and what can be done with the chosen block: a thumb reaches it however long the email is.
struct NewsletterBuilderBar: View {
  let builder: NewsletterBuilder
  let history: NewsletterHistory
  let undo: () -> Void
  let redo: () -> Void

  var body: some View {
    HStack(spacing: NessieSpace.s0) {
      NessieIconButton(.undo, label: newsletterText("builder.undo"), action: undo).disabled(history.past.isEmpty)
      NessieIconButton(.redo, label: newsletterText("builder.redo"), action: redo).disabled(history.future.isEmpty)
      Spacer()
      if let block = builder.selected {
        let id = NewsletterTree.id(block)
        NessieIconButton(.arrowUp, label: newsletterText("builder.moveUp")) { builder.step(id, by: -1) }
          .disabled(!builder.canStep(id, by: -1))
        NessieIconButton(.arrowDown, label: newsletterText("builder.moveDown")) { builder.step(id, by: 1) }
          .disabled(!builder.canStep(id, by: 1))
        NessieIconButton(
          .pencil, label: newsletterText("builder.editBlock", ["block": newsletterBlockName(block["type"].text)])
        ) { builder.sheet = .settings }
        NessieMoreButton(sections: builder.menu(id))
      }
    }
  }
}

/// The chosen block's settings, over the lower half of the screen so the email above shows each change.
struct NewsletterBlockSettings: View {
  @Environment(\.dismiss) private var dismiss
  let builder: NewsletterBuilder
  let catalogue: ChatValue
  let assets: NewsletterPictureChoices
  let accent: String

  var body: some View {
    let block = builder.selected ?? .null
    let type = block["type"].text
    NavigationStack {
      ThemedForm {
        NewsletterProperties(props: block["props"], fields: catalogue["settings"][type].items, catalogue: catalogue,
          assets: assets, accent: accent) { builder.update(NewsletterTree.id(block), $0) }
      }
      .navigationTitle(type.isEmpty ? "" : newsletterBlockName(type))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { Button(newsletterText("builder.done")) { dismiss() } }
    }
    .presentationDetents([.medium, .large])
    .onChange(of: type.isEmpty, initial: true) { _, isGone in if isGone { dismiss() } }
  }
}
