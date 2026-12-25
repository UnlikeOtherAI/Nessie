import NessieUI
import SwiftUI

/// Where a link goes: the words that get it, or the link that is being changed.
struct DocsLinkPlace: Equatable {
  var path: [Int]
  var range: NSRange
  /// The address the words already have.
  var href: String?
}

/// The line a person is writing: its words in their styles, and the web editor's tools for the words selected.
struct DocsLineEditor: View {
  @ObservedObject var session: DocsEditorSession
  let line: DocsEditorLine
  let items: [DocsInline]
  @Binding var selected: [Int]?
  @Binding var selection: NSRange
  @Binding var linking: DocsLinkPlace?
  @Binding var inserting: DocsInsertion?
  /// Marks chosen with no words selected. The next typed word takes them.
  @State private var pending: Set<DocsMark>?

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      NessieFormatBar(marks + kinds + links)
      NessieStyledTextArea(
        docsText("field.editor"), runs: items.map(\.editorRun), selection: $selection, takesFocus: true
      ) { range, text in
        let marks = pending
        let caret = change { $0.docsReplace(range, with: text, pending: marks) }
        selection = NSRange(location: caret ?? range.location, length: 0)
        pending = nil
      }
    }
    .onChange(of: selection) { _, _ in pending = nil }
  }

  @discardableResult
  private func change<Result>(_ edit: (inout [DocsInline]) -> Result) -> Result? {
    session.edit { blocks in blocks.docsRuns(line.path, edit) }
  }

  private var marks: [NessieFormatItem] {
    let active = pending ?? items.docsMarks(in: selection)
    func tool(_ mark: DocsMark, _ key: String, _ icon: NessieIconName) -> NessieFormatItem {
      NessieFormatItem(docsText(key), icon: icon, isActive: active.contains(mark)) {
        if selection.length > 0 {
          let range = selection
          change { $0.docsToggle(mark, in: range) }
        } else {
          pending = active.docsToggled(mark)
        }
      }
    }
    return [
      tool(.bold, "mark.bold", .bold), tool(.italic, "mark.italic", .italic),
      tool(.underline, "mark.underline", .underline), tool(.strike, "mark.strike", .strikethrough),
      tool(.code, "mark.code", .code)
    ]
  }

  /// What the line as a whole is. Choosing what it already is makes it a paragraph again.
  private var kinds: [NessieFormatItem] {
    let active = session.blocks.docsKinds(line.path)
    func turn(_ kind: DocsLineKind) {
      let back = kind.headingLevel != nil && active.contains(kind)
      selected = session.edit { $0.docsSetKind(line.path, back ? .paragraph : kind) }
    }
    func heading(_ kind: DocsLineKind, _ level: String) -> NessieFormatItem {
      NessieFormatItem(
        docsText("style.heading", ["level": level]), title: "H" + level, isActive: active.contains(kind)
      ) { turn(kind) }
    }
    func block(_ kind: DocsLineKind, _ key: String, _ icon: NessieIconName) -> NessieFormatItem {
      NessieFormatItem(docsText(key), icon: icon, isActive: active.contains(kind)) { turn(kind) }
    }
    return [
      heading(.heading1, "1"), heading(.heading2, "2"), block(.bulletList, "style.bulletList", .list),
      block(.numberedList, "style.numberedList", .numberedList), block(.quote, "style.quote", .quote),
      block(.code, "style.code", .codeBlock)
    ]
  }

  private var links: [NessieFormatItem] {
    let around = items.docsLinkAround(selection)
    var tools = [
      NessieFormatItem(docsText("link.add"), icon: .link, isActive: around != nil) {
        linking = DocsLinkPlace(path: line.path, range: around?.range ?? selection, href: around?.href)
      }
    ]
    if let around {
      tools.append(NessieFormatItem(docsText("link.remove"), icon: .linkRemove) {
        change { $0.docsLink(around.range, to: nil) }
      })
    }
    tools.append(NessieFormatItem(docsText("link.document"), icon: .document) {
      inserting = .documentLink(line.path, selection)
    })
    return tools
  }
}

extension DocsInline {
  /// The run as the editor shows it. A name and a link to a page look like links, because they go as a whole.
  var editorRun: NessieRichRun {
    let atom = DocsLinks.internalLink("atom", "")
    switch self {
    case .lineBreak: return NessieRichRun("\n")
    case .wikilink(let title, _): return NessieRichRun(title, target: atom)
    case .mention(_, _, let text): return NessieRichRun(text, target: atom)
    case .text(let words, let marks), .link(let words, let marks, _, _):
      var target: URL?
      if case .link(_, _, let href, _) = self { target = DocsLinks.url(href) ?? atom }
      return NessieRichRun(
        words, bold: marks.contains(.bold), italic: marks.contains(.italic), code: marks.contains(.code),
        strike: marks.contains(.strike), target: target, underline: marks.contains(.underline))
    }
  }
}
