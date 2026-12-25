import NessieUI
import SwiftUI

/// The sheets of the editor: line kinds, a link, the document's details and the name of a version.
struct DocsEditorSheets: ViewModifier {
  @ObservedObject var session: DocsEditorSession
  @Binding var selected: [Int]?
  @Binding var kinds: DocsKindChoice?
  @Binding var selection: NSRange
  @Binding var linking: DocsLinkPlace?
  @Binding var details: Bool
  @Binding var naming: Bool

  @State private var words = ""
  @State private var address = ""
  @State private var comment = ""

  func body(content: Content) -> some View {
    content
      .nessieSheet(
        docsText(kinds?.turning == true ? "line.turnInto" : "line.addBelow"),
        isPresented: Binding(get: { kinds != nil }, set: { if !$0 { kinds = nil } }), size: .medium
      ) { choices.nessiePageMargin() }
      .nessieSheet(
        docsText("link.add"),
        isPresented: Binding(get: { linking != nil }, set: { if !$0 { linking = nil } }), size: .medium,
        confirm: NessieSheetAction(docsText("link.add"), disabled: !isAllowed) { addLink() }
      ) { link.nessiePageMargin() }
      .onChange(of: linking) { _, place in
        guard let place else { return }
        address = place.href ?? ""
        words = ""
      }
      .nessieSheet(docsText("action.details"), isPresented: $details, size: .medium) {
        fields.nessiePageMargin()
      }
      .nessieSheet(
        docsText("title.nameVersion"), isPresented: $naming, size: .medium,
        confirm: NessieSheetAction(docsText("action.nameVersionSubmit"), disabled: trimmed(comment).isEmpty) {
          name()
        }
      ) {
        NessieFormField(docsText("field.changeComment")) {
          NessieTextField(docsText("field.changeCommentPlaceholder"), text: $comment)
        }
        .nessiePageMargin()
      }
  }

  private func trimmed(_ value: String) -> String { value.trimmingCharacters(in: .whitespacesAndNewlines) }

  private var choices: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      ForEach(offered, id: \.self) { kind in
        NessieLink(title(kind), icon: icon(kind)) { choose(kind) }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  /// A line cannot turn into a table or a divider, and a table cell takes no table of its own.
  private var offered: [DocsLineKind] {
    let inCell = kinds.map { session.blocks.docsCell($0.path) != nil } ?? false
    let turning = kinds?.turning == true
    return DocsLineKind.allCases.filter { kind in
      if turning, kind == .table || kind == .rule { return false }
      return !(inCell && kind == .table)
    }
  }

  private func title(_ kind: DocsLineKind) -> String {
    if let level = kind.headingLevel { return docsText("style.heading", ["level": String(level)]) }
    switch kind {
    case .paragraph, .heading1, .heading2, .heading3: return docsText("style.paragraph")
    case .bulletList: return docsText("style.bulletList")
    case .numberedList: return docsText("style.numberedList")
    case .taskList: return docsText("style.taskList")
    case .quote: return docsText("style.quote")
    case .code: return docsText("style.code")
    case .table: return docsText("style.table")
    case .rule: return docsText("style.rule")
    }
  }

  private func icon(_ kind: DocsLineKind) -> NessieIconName {
    switch kind {
    case .paragraph: return .textBlock
    case .heading1, .heading2, .heading3: return .heading
    case .bulletList: return .list
    case .numberedList: return .numberedList
    case .taskList: return .checklist
    case .quote: return .quote
    case .code: return .codeBlock
    case .table: return .spreadsheet
    case .rule: return .minus
    }
  }

  private func choose(_ kind: DocsLineKind) {
    guard let choice = kinds else { return }
    kinds = nil
    selected = session.edit { blocks in
      choice.turning ? blocks.docsSetKind(choice.path, kind) : blocks.docsInsert(after: choice.path, kind)
    }
  }

  /// No address takes away the link the words have.
  private var isAllowed: Bool {
    let href = trimmed(address)
    return href.isEmpty ? linking?.href != nil : DocsHTMLReader.isAllowedLink(href)
  }

  private var link: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieFormField(docsText("link.address"), isRequired: linking?.href == nil) {
        NessieTextField("https://", text: $address)
          .keyboardType(.URL)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
      }
      // With no words selected, the link brings its own.
      if linking?.range.length == 0 {
        NessieFormField(docsText("link.words")) { NessieTextField(docsText("link.words"), text: $words) }
      }
    }
  }

  private func addLink() {
    guard let place = linking else { return }
    let href = trimmed(address)
    let own = trimmed(words).isEmpty ? href : trimmed(words)
    let caret = session.edit { blocks in
      blocks.docsRuns(place.path) { items -> Int in
        var range = place.range
        if range.length == 0 {
          let end = items.docsReplace(range, with: own)
          range = NSRange(location: end - own.utf16.count, length: own.utf16.count)
        }
        items.docsLink(range, to: href.isEmpty ? nil : href)
        return NSMaxRange(range)
      }
    }
    if let caret { selection = NSRange(location: caret, length: 0) }
    linking = nil
  }

  private var fields: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieFormField(docsText("field.labels")) {
        NessieTextField(
          docsText("field.labelsPlaceholder"), text: Binding(get: { session.labels }, set: { session.relabel($0) }))
      }
      NessieFormField(docsText("field.summary")) {
        NessieTextArea(
          docsText("field.summary"),
          text: Binding(get: { session.summary }, set: { session.summarise($0) }))
      }
    }
  }

  private func name() {
    let value = trimmed(comment)
    comment = ""
    naming = false
    Task { await session.save(comment: value) }
  }
}
