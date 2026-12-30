import NessieUI
import SwiftUI

/// An agent's words as T3 sets them: 16-point text, code without a tile, files as chips with their own icon.
struct T3Markdown: View {
  @Environment(\.t3OpenThread) private var openThread
  let text: String
  var files: T3FileChips?
  var ink: T3Look.Ink = .foreground

  var body: some View {
    T3MarkdownBlocks(blocks: ChatMarkdownParser.blocks(text), files: files ?? [:], ink: ink)
      .frame(maxWidth: .infinity, alignment: .leading)
      .environment(\.openURL, OpenURLAction { url in
        if T3Link(url) == .thread {
          openThread?(url.absoluteString)
        } else {
          ChatMessageLinks.take(url)
        }
        return .handled
      })
  }
}

private struct T3MarkdownBlocks: View {
  @Environment(\.t3Look) private var look
  @Environment(\.t3ThreadLinks) private var threads
  let blocks: [ChatMarkdownBlock]
  let files: T3FileChips
  let ink: T3Look.Ink

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      ForEach(Array(blocks.enumerated()), id: \.offset) { index, block in view(block, first: index == 0) }
    }
  }

  private func words(_ text: String, _ size: CGFloat = 16, _ weight: Font.Weight = .regular) -> some View {
    let height = size == 16 ? 23 : size * 1.35
    let leading = max(0, (height - size * 1.193) * look.scale)
    return T3Inline(look: look, size: size, weight: weight, ink: ink, files: files, threads: threads).text(text)
      .lineSpacing(leading).padding(.vertical, leading / 2)
      .textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: .infinity, alignment: .leading)
  }

  private func view(_ block: ChatMarkdownBlock, first: Bool) -> AnyView {
    switch block {
    case .heading(let level, let text):
      return AnyView(
        words(text, CGFloat(max(15, 23 - 2 * level)), .bold).padding(.top, first ? 0 : 8)
          .accessibilityAddTraits(.isHeader))
    case .paragraph(let text): return AnyView(words(text))
    case .code(let language, let text): return AnyView(T3Code(language: language, text: text))
    case .quote(let inner):
      return AnyView(
        HStack(alignment: .top, spacing: 12) {
          Rectangle().fill(look[.border]).frame(width: 2)
          T3MarkdownBlocks(blocks: inner, files: files, ink: ink)
        }.fixedSize(horizontal: false, vertical: true))
    case .list(let ordered, let start, let items): return AnyView(list(ordered, start, items))
    case .table(let header, let alignments, let rows): return AnyView(table(header, alignments, rows))
    case .rule:
      return AnyView(Rectangle().fill(look[.border]).frame(height: 1).padding(.vertical, 8))
    }
  }

  private func list(_ ordered: Bool, _ start: Int, _ items: [ChatMarkdownListItem]) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      ForEach(Array(items.enumerated()), id: \.offset) { index, item in
        HStack(alignment: .firstTextBaseline, spacing: 12 * look.scale) {
          if let checked = item.checked {
            Image(systemName: checked ? "checkmark.square.fill" : "square").font(look.font(.label))
              .foregroundStyle(look[checked ? .link : .muted])
          } else {
            Text(ordered ? String(start + index) + "." : "•").font(look.font(.body)).monospacedDigit()
              .foregroundStyle(look[ink]).frame(minWidth: ordered ? 18 * look.scale : 8, alignment: .trailing)
          }
          T3MarkdownBlocks(blocks: item.blocks, files: files, ink: ink)
        }
      }
    }
  }

  private func table(_ header: [String], _ alignments: [ChatMarkdownAlignment], _ rows: [[String]]) -> some View {
    func side(_ column: Int) -> Alignment {
      guard column < alignments.count else { return .leading }
      return alignments[column] == .center ? .center : alignments[column] == .trailing ? .trailing : .leading
    }
    func cell(_ text: String, _ column: Int, _ weight: Font.Weight) -> some View {
      T3Inline(look: look, size: 16, weight: weight, ink: ink, files: files, threads: threads).text(text)
        .textSelection(.enabled)
        .frame(maxWidth: 260 * look.scale, alignment: side(column)).fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, 10).padding(.vertical, 7)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: side(column))
        .overlay(alignment: .trailing) { Rectangle().fill(look[.border]).frame(width: 0.5) }
    }
    return ScrollView(.horizontal, showsIndicators: false) {
      Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
        GridRow {
          ForEach(Array(header.enumerated()), id: \.offset) { cell($0.element, $0.offset, .bold) }
        }.background(look[.code])
        ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
          GridRow {
            ForEach(Array(row.enumerated()), id: \.offset) { cell($0.element, $0.offset, .regular) }
          }.overlay(alignment: .top) { Rectangle().fill(look[.border]).frame(height: 0.5) }
        }
      }
      .clipShape(.rect(cornerRadius: 8))
      .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(look[.border], lineWidth: 0.5) }
    }
    .padding(.top, 4).padding(.bottom, 4)
  }
}
