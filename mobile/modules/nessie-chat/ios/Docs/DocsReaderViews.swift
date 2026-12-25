import NessieUI
import SwiftUI

/// Where a tap in a document goes: to another screen of the app, or to a page that does not exist yet.
enum DocsDestination: Hashable {
  case address(String)
  case createPage(title: String)
}

enum DocsLinks {
  /// The address of a document, wherever it is opened from.
  static func address(_ page: String) -> String { "/knowledge-base/pages/" + ClientsLink.segment(page) }

  /// A link inside the app. It is a URL only so the text can be tapped; nothing loads it.
  static func internalLink(_ kind: String, _ value: String) -> URL? {
    var parts = URLComponents()
    parts.scheme = "nessie-doc"
    parts.host = kind
    parts.percentEncodedPath = kind == "address" ? value : "/" + ChatPath.encodedRouteSegment(value)
    if parts.url == nil {
      parts.percentEncodedPath = "/" + ChatPath.encodedRouteSegment(value)
    }
    return parts.url
  }

  /// What a tapped link asks for. Nil for anything that is not one of ours.
  static func destination(_ url: URL) -> DocsDestination? {
    guard url.scheme == "nessie-doc" else { return nil }
    switch url.host {
    case "page": return .address(address(url.lastPathComponent))
    case "address": return .address(url.path)
    case "create": return .createPage(title: url.lastPathComponent)
    default: return nil
    }
  }

  /// The URL a stored link opens with. Only the destinations the web editor admits become links.
  static func url(_ href: String) -> URL? {
    guard DocsHTMLReader.isAllowedLink(href) else { return nil }
    if let url = URL(string: href), url.scheme != nil { return url }
    return href.hasPrefix("/") ? internalLink("address", href) : nil
  }
}

/// The body of a document as it is read: one view per block.
struct DocsBlocksView: View {
  let blocks: [DocsBlock]
  var api: ChatAPI?
  /// Where the blocks stand in the document, as `docsLines` counts it.
  var path: [Int] = []
  var open: (DocsDestination) -> Void = { _ in }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      ForEach(Array(blocks.enumerated()), id: \.offset) { index, block in
        DocsBlockView(block: block, api: api, path: path + [index], open: open)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

struct DocsBlockView: View {
  let block: DocsBlock
  var api: ChatAPI?
  var path: [Int] = []
  var open: (DocsDestination) -> Void = { _ in }

  /// Heading levels one to six, each with the text role that draws it.
  private static let roles: [NessieTextStyle] = [.title, .title, .heading, .bodyStrong, .bodyStrong, .bodyStrong]

  var body: some View {
    switch block {
    case .paragraph(let items):
      DocsLineView(items: items, role: .body, path: path, open: open)
    case .heading(let level, let items):
      DocsLineView(
        items: items, role: Self.roles[max(1, min(level, Self.roles.count)) - 1], heading: true, path: path,
        open: open)
    case .quote(let inner):
      NessieInset { DocsBlocksView(blocks: inner, api: api, path: path, open: open) }
    case .list(let ordered, let start, _, let items):
      DocsListView(ordered: ordered, start: start, items: items, api: api, path: path, open: open)
    case .code(let language, let text):
      VStack(alignment: .leading, spacing: NessieSpace.s4) {
        if !language.isEmpty { Text(language).nessieText(.caption, .inkMuted) }
        NessieCodeBlock(text, wraps: false)
      }
    case .table(let rows):
      DocsTableView(rows: rows, api: api, path: path, open: open)
    case .image(let source, let alternate, _):
      DocsPictureView(source: source, alternate: alternate)
    case .rule:
      NessieDivider()
    case .embed(let identifier):
      DocsEmbedView(api: api, identifier: identifier, open: open)
    case .unsupported(_, let text):
      NessieInset { Text(text).nessieText(.body, .inkMuted).textSelection(.enabled) }
    }
  }
}

/// One line of running text with its styles, links and page links. While a document is read with its notes, a line
/// also shows the notes in it and takes new ones.
struct DocsLineView: View {
  @Environment(\.docsNotes) private var notes
  let items: [DocsInline]
  let role: NessieTextStyle
  var heading = false
  var path: [Int] = []
  var open: (DocsDestination) -> Void = { _ in }

  var body: some View {
    line
      .environment(\.openURL, OpenURLAction { url in
        guard url.scheme == "nessie-doc" else { return ChatMessageLinks.follow(url) }
        guard let target = DocsLinks.destination(url) else { return .discarded }
        open(target)
        return .handled
      })
  }

  @ViewBuilder private var line: some View {
    let marks = notes?.marks[path] ?? []
    if let notes, notes.add != nil || !marks.isEmpty, !items.isEmpty {
      NessieAnnotatedText(
        items.map(\.readerRun), marks: marks, style: role, isHeading: heading,
        selectionAction: notes.add.map { add in
          NessieSelectionAction(docsText("notes.add")) { add(path, $0) }
        },
        onOpen: notes.open)
    } else {
      NessieRichText(items.map(\.readerRun))
        .nessieText(role, .ink)
        .textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityAddTraits(heading ? .isHeader : [])
    }
  }
}

extension DocsInline {
  /// The run as a reader sees it, with the place its link opens.
  var readerRun: NessieRichRun {
    switch self {
    case .lineBreak: return NessieRichRun("\n")
    case .mention(_, _, let text): return NessieRichRun(text, isHighlighted: true)
    case .wikilink(let title, let pageID):
      let kind = pageID.isEmpty ? "create" : "page"
      return NessieRichRun(
        title, target: DocsLinks.internalLink(kind, pageID.isEmpty ? title : pageID), underline: true)
    case .text(let words, let marks):
      return Self.run(words, marks, underline: marks.contains(.underline))
    case .link(let words, let marks, let href, _):
      return Self.run(words, marks, underline: true, target: DocsLinks.url(href))
    }
  }

  private static func run(
    _ words: String, _ marks: Set<DocsMark>, underline: Bool, target: URL? = nil
  ) -> NessieRichRun {
    NessieRichRun(
      words, bold: marks.contains(.bold), italic: marks.contains(.italic), code: marks.contains(.code),
      strike: marks.contains(.strike), target: target, underline: underline)
  }
}

struct DocsListView: View {
  @Environment(\.nessiePalette) private var palette
  let ordered: Bool
  let start: Int
  let items: [DocsListItem]
  var api: ChatAPI?
  var path: [Int] = []
  var open: (DocsDestination) -> Void = { _ in }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      ForEach(Array(items.enumerated()), id: \.offset) { index, item in
        HStack(alignment: .top, spacing: NessieSpace.s8) {
          mark(index: index, checked: item.checked)
            .padding(.top, NessieSpace.s2)
            .frame(minWidth: NessieSpace.s24, alignment: ordered ? .trailing : .leading)
          VStack(alignment: .leading, spacing: NessieSpace.s4) {
            ForEach(Array(item.blocks.enumerated()), id: \.offset) { place, block in
              DocsBlockView(block: block, api: api, path: path + [index, place], open: open)
            }
          }
        }
      }
    }
  }

  @ViewBuilder private func mark(index: Int, checked: Bool?) -> some View {
    if let checked {
      NessieIcon(checked ? .checkboxOn : .checkboxOff, size: .lg, role: checked ? .accent : .inkSubtle)
    } else if ordered {
      Text("\(start + index).").monospacedDigit().nessieText(.body, .inkMuted)
    } else {
      Text("•").nessieText(.body, .inkMuted)
    }
  }
}

struct DocsTableView: View {
  @Environment(\.nessiePalette) private var palette
  let rows: [[DocsTableCell]]
  var api: ChatAPI?
  var path: [Int] = []
  var open: (DocsDestination) -> Void = { _ in }

  private var outline: RoundedRectangle { RoundedRectangle.nessie(NessieRadius.md) }

  var body: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      Grid(alignment: .leading, horizontalSpacing: NessieSpace.s0, verticalSpacing: NessieSpace.s0) {
        ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
          GridRow {
            ForEach(Array(row.enumerated()), id: \.offset) { column, cell in
              DocsTableCellView(cell: cell, api: api, path: path + [index, column], open: open)
            }
          }
        }
      }
      .overlay { outline.strokeBorder(palette.border, lineWidth: NessieSize.borderWidth) }
      .clipShape(outline)
    }
  }
}

private struct DocsTableCellView: View {
  @Environment(\.nessiePalette) private var palette
  let cell: DocsTableCell
  var api: ChatAPI?
  let path: [Int]
  var open: (DocsDestination) -> Void = { _ in }

  private var rule: Color { palette.divider }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      ForEach(Array(cell.blocks.enumerated()), id: \.offset) { index, block in
        DocsBlockView(block: block, api: api, path: path + [index], open: open)
      }
    }
    .padding(.horizontal, NessieSpace.s12)
    .padding(.vertical, NessieSpace.s8)
    .frame(minWidth: NessieSize.touchTarget * 2, maxWidth: NessieSize.readableWidth / 2, alignment: .leading)
    .background(cell.header ? palette.surfaceRaised : palette.surface)
    .overlay(alignment: .trailing) { Rectangle().fill(rule).frame(width: NessieSize.borderWidth) }
    .overlay(alignment: .bottom) { Rectangle().fill(rule).frame(height: NessieSize.borderWidth) }
  }
}
