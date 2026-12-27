import SwiftUI

/// The web's block catalogue: what each block is for, in the order the add list shows them.
private let newsletterBlockGroups: [(String, [String])] = [
  ("write", ["Heading", "Text", "Picture", "Button", "Logo", "Social"]),
  ("arrange", ["Section", "Card", "Columns", "Divider", "Spacer"]),
  ("showcase", ["Hero", "Gallery", "Video", "Feature", "Badge"]),
  ("people", ["Quote", "Person", "Rating", "Stat"]),
  ("information", ["Steps", "Table", "Faq", "Event", "Progress", "Menu"]),
  ("shop", ["Product", "Products", "Price", "Pricing", "Coupon"]),
]

private func newsletterBlockKey(_ type: String) -> String {
  "builder.blocks." + (type == "Picture" ? "image" : type.lowercased())
}

func newsletterBlockName(_ type: String) -> String { newsletterText(newsletterBlockKey(type) + ".name") }

/// The first words a block shows, so blocks of one kind can be told apart.
private func newsletterBlockExcerpt(_ props: ChatValue) -> String {
  let text = props["html"].text
    .replacingOccurrences(of: "<[^>]+>", with: " ", options: .regularExpression)
    .replacingOccurrences(of: "&amp;", with: "&").replacingOccurrences(of: "&nbsp;", with: " ")
    .split(whereSeparator: \.isWhitespace).joined(separator: " ")
  let fields = ["eyebrow", "title", "heading", "text", "name", "label", "caption", "alt"]
  let words = [text] + fields.map { props[$0].text }
  return words.first { !$0.isEmpty } ?? ""
}

/// The email's blocks in reading order, each a way to it: a long email is crossed without scrolling, and a screen
/// reader hears what is in it.
struct NewsletterOutline: View {
  let blocks: [ChatValue]
  let selection: String?
  let open: (String) -> Void
  private struct Line: Identifiable { let id: String; let type: String; let words: String; let depth: Int }
  private func lines(_ blocks: [ChatValue], _ depth: Int) -> [Line] {
    blocks.flatMap { block -> [Line] in
      let own = Line(id: NewsletterTree.id(block), type: block["type"].text,
        words: newsletterBlockExcerpt(block["props"]), depth: depth)
      return [own] + NewsletterTree.shown(block).flatMap { lines(block["props"][$0].items, depth + 1) }
    }
  }
  var body: some View {
    DisclosureGroup(newsletterText("builder.outline.title")) {
      if blocks.isEmpty { Text(newsletterText("builder.outline.empty")).foregroundStyle(.secondary) }
      ForEach(lines(blocks, 0)) { line in
        Button { open(line.id) } label: {
          VStack(alignment: .leading) {
            Text(newsletterBlockName(line.type))
            if !line.words.isEmpty { Text(line.words).font(.caption).foregroundStyle(.secondary).lineLimit(2) }
          }
          .padding(.leading, CGFloat(line.depth) * 16)
          .frame(maxWidth: .infinity, alignment: .leading)
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(line.id == selection ? .isSelected : [])
      }
    }
  }
}

/// The blocks an email is made of, grouped by what they are for, each with its line of help.
struct NewsletterBlockPicker: View {
  let kinds: [String]
  let add: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    NavigationStack {
      ThemedList {
        ForEach(newsletterBlockGroups, id: \.0) { group, types in
          let shown = types.filter(kinds.contains)
          if !shown.isEmpty {
            Section(newsletterText("builder.categories." + group)) {
              ForEach(shown, id: \.self) { type in
                Button {
                  add(type)
                  dismiss()
                } label: {
                  VStack(alignment: .leading) {
                    Text(newsletterBlockName(type))
                    Text(newsletterText(newsletterBlockKey(type) + ".help")).font(.caption).foregroundStyle(.secondary)
                  }
                }
              }
            }
          }
        }
      }
      .navigationTitle(newsletterText("builder.addBlock"))
      .toolbar { Button(newsletterText("actions.cancel")) { dismiss() } }
    }
  }
}

func newsletterWords() -> [String:String] {
  var words: [String:String] = [:]
  for key in ["answer", "button", "caption", "heading", "label", "month", "name", "question", "role", "text"] {
    words[key] = newsletterText("builder.placeholders." + key)
  }
  words["itemHeading"] = newsletterText("layouts.copy.itemHeading")
  words["itemCaption"] = newsletterText("layouts.copy.caption")
  return words
}
