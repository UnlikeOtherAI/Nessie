import NessieUI
import SwiftUI

struct ChatMarkdown: View {
  @Environment(\.chatAPI) private var api
  let text: String
  var mentions = ChatMentions()
  var message: ChatValue = .null
  var openMention: ((String) -> Void)?
  var openAgentMention: ((String) -> Void)?

  var body: some View {
    InlinePictures(api: api, markdown: text) { words in
      ChatMarkdownBlocks(
        blocks: ChatMarkdownParser.blocks(words), mentions: mentions, message: message)
    }
      .frame(maxWidth: .infinity, alignment: .leading)
      .environment(\.openURL, OpenURLAction { url in
        guard url.scheme == ChatMentions.scheme else {
          ChatMessageLinks.take(url)
          return .handled
        }
        let id = url.lastPathComponent
        guard UUID(uuidString: id) != nil else { return .discarded }
        if url.host == "agent" {
          guard let openAgentMention else { return .discarded }
          openAgentMention(id)
          return .handled
        }
        guard let openMention else { return .discarded }
        openMention(id)
        return .handled
      })
  }
}

/// Where a link somebody wrote leads, as on Android (`PageSession.follow`). A path of the app opens
/// through its own navigation. A web address goes there too: the core opens the app's own pages, in
/// whichever team they are, and hands any other address to the browser.
enum ChatMessageLinks {
  /// A path of the app: no scheme, one leading slash and nothing a path may not hold.
  static func appPath(_ url: URL) -> String? {
    guard url.scheme == nil else { return nil }
    return NativeCardLinks.appPath(url.relativeString)
  }

  /// http or https, a host and no credentials.
  static func isWeb(_ url: URL) -> Bool {
    guard let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme), let host = url.host,
      !host.isEmpty, url.user == nil, url.password == nil, url.relativeString.utf16.count <= 2048
    else { return false }
    return true
  }

  /// A link a person can follow: one the app opens, or a web address.
  static func follows(_ url: URL) -> Bool { appPath(url) != nil || isWeb(url) }

  /// A link in a message. Anything but a path or a web address is no link.
  @MainActor static func take(_ url: URL) {
    if let path = appPath(url) { PhoneStackHost.current?.ask("open", path) } else { _ = follow(url) }
  }

  /// A web address in a document, an email or a message. The system has the rest: mail, telephone, maps.
  @MainActor static func follow(_ url: URL) -> OpenURLAction.Result {
    guard isWeb(url), let stack = PhoneStackHost.current else { return .systemAction }
    stack.ask("follow", url.absoluteString)
    return .handled
  }
}

private struct ChatMarkdownBlocks: View {
  @EnvironmentObject private var palette: ChatPalette
  let blocks: [ChatMarkdownBlock]
  let mentions: ChatMentions
  let message: ChatValue

  private func inline(_ text: String) -> AttributedString {
    let parsed =
      (try? AttributedString(
        markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)))
      ?? AttributedString(text)
    var content = mentions.markedUp(parsed, message: message)
    for run in content.runs {
      if let link = run.link, link.scheme == ChatMentions.scheme {
        content[run.range].foregroundColor = palette.link
        content[run.range].backgroundColor = palette.contentSelection
        content[run.range].inlinePresentationIntent =
          (run.inlinePresentationIntent ?? []).union(.stronglyEmphasized)
      } else if let link = run.link {
        if ChatMessageLinks.follows(link) {
          content[run.range].foregroundColor = palette.link
        } else {
          // An address the app does not follow is plain words, not a link that does nothing.
          content[run.range].link = nil
        }
      }
    }
    return content
  }

  private func headingFont(_ level: Int) -> Font {
    switch level {
    case 1: .title2.bold()
    case 2: .title3.bold()
    case 3: .headline
    default: .subheadline.bold()
    }
  }

  private func cellAlignment(_ value: ChatMarkdownAlignment) -> Alignment {
    switch value {
    case .leading: .leading
    case .center: .center
    case .trailing: .trailing
    }
  }

  private func gridAlignment(_ value: ChatMarkdownAlignment) -> HorizontalAlignment {
    switch value {
    case .leading: .leading
    case .center: .center
    case .trailing: .trailing
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
        view(block)
      }
    }
  }

  /// A fenced block: a flowchart that can be read is drawn, anything else is its source.
  private func codeBlock(language: String, text: String) -> AnyView {
    if language == "mermaid" {
      if let diagram = ChatTeamDiagram.parse(text) { return AnyView(ChatTeamDiagramView(diagram: diagram)) }
      if let chart = ChatFlowchart.parse(text) { return AnyView(NativeCardDiagram.flowchart(chart)) }
    }
    return AnyView(
      VStack(alignment: .leading, spacing: 4) {
        if !language.isEmpty {
          Text(language).font(.caption2).foregroundStyle(palette.textMuted)
        }
        ScrollView(.horizontal, showsIndicators: false) {
          Text(text.isEmpty ? " " : text).font(.system(.footnote, design: .monospaced))
            .foregroundStyle(palette.text).textSelection(.enabled)
            .fixedSize(horizontal: true, vertical: true)
        }
      }
      .padding(10).frame(maxWidth: .infinity, alignment: .leading)
      .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 8)))
  }

  private func view(_ block: ChatMarkdownBlock) -> AnyView {
    switch block {
    case .heading(let level, let text):
      return AnyView(
        NessieRichText(attributed: inline(text)).font(headingFont(level)).foregroundStyle(palette.text)
          .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
          .accessibilityAddTraits(.isHeader))
    case .paragraph(let text):
      return AnyView(
        NessieRichText(attributed: inline(text)).foregroundStyle(palette.text)
          .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading))
    case .code(let language, let text):
      return codeBlock(language: language, text: text)
    case .quote(let inner):
      return AnyView(
        HStack(alignment: .top, spacing: 8) {
          Rectangle().fill(palette.divider).frame(width: 3)
          ChatMarkdownBlocks(blocks: inner, mentions: mentions, message: message)
            .foregroundStyle(palette.textMuted)
        }.fixedSize(horizontal: false, vertical: true))
    case .list(let ordered, let start, let items):
      return AnyView(
        VStack(alignment: .leading, spacing: 4) {
          ForEach(Array(items.enumerated()), id: \.offset) { index, item in
            HStack(alignment: .firstTextBaseline, spacing: 6) {
              if let checked = item.checked {
                Image(systemName: checked ? "checkmark.square.fill" : "square")
                  .foregroundStyle(palette.textMuted).accessibilityHidden(true)
              } else {
                Text(ordered ? String(start + index) + "." : "•")
                  .foregroundStyle(palette.textMuted).monospacedDigit()
                  .frame(minWidth: ordered ? 22 : 12, alignment: .trailing)
              }
              ChatMarkdownBlocks(blocks: item.blocks, mentions: mentions, message: message)
            }
          }
        })
    case .table(let header, let alignments, let rows):
      return AnyView(
        ScrollView(.horizontal, showsIndicators: false) {
          Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
            GridRow {
              ForEach(Array(header.enumerated()), id: \.offset) { column, cell in
                let align = column < alignments.count ? alignments[column] : .leading
                NessieRichText(attributed: inline(cell)).font(.subheadline.bold()).foregroundStyle(palette.text)
                  .padding(.horizontal, 10).padding(.vertical, 6)
                  .frame(minWidth: 60, alignment: cellAlignment(align))
                  .background(palette.controlSurface)
                  .gridColumnAlignment(gridAlignment(align))
              }
            }
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
              GridRow {
                ForEach(Array(row.enumerated()), id: \.offset) { column, cell in
                  let align = column < alignments.count ? alignments[column] : .leading
                  NessieRichText(attributed: inline(cell)).foregroundStyle(palette.text)
                    .padding(.horizontal, 10).padding(.vertical, 6)
                    .frame(minWidth: 60, alignment: cellAlignment(align))
                    .overlay(alignment: .top) { Rectangle().fill(palette.divider).frame(height: 0.5) }
                }
              }
            }
          }
          .overlay(RoundedRectangle(cornerRadius: 6).stroke(palette.divider, lineWidth: 0.5))
          .clipShape(RoundedRectangle(cornerRadius: 6))
        })
    case .rule:
      return AnyView(Divider().overlay(palette.divider))
    }
  }
}
