import Foundation

func check(_ condition: Bool, _ what: String) {
  guard !condition else { return }
  FileHandle.standardError.write(Data(("failed: " + what + "\n").utf8))
  exit(1)
}

func block(_ type: String, _ id: String, _ lists: [String: [ChatValue]] = [:], layout: String = "") -> ChatValue {
  var props: [String: ChatValue] = ["id": .string(id)]
  if !layout.isEmpty { props["layout"] = .string(layout) }
  for (name, list) in lists { props[name] = .array(list) }
  return .object(["type": .string(type), "props": .object(props)])
}

/// An email in one line: "title band(blocks: text)".
func line(_ content: [ChatValue]?) -> String {
  guard let content else { return "refused" }
  return content.map { block in
    let inside = NewsletterTree.shown(block).map { line(block["props"][$0].items) }
    return NewsletterTree.id(block) + (inside.isEmpty ? "" : "(" + inside.joined(separator: "|") + ")")
  }.joined(separator: " ")
}

typealias Tree = NewsletterTree
typealias Place = NewsletterPlace

let empty: [String: [ChatValue]] = ["left": [], "middle": [], "middleRight": [], "right": []]
let email = [
  block("Heading", "title"),
  block("Section", "band", ["blocks": [
    block("Columns", "pair", empty.merging(["left": [block("Text", "one")], "right": [block("Card", "card", ["blocks": [
      block("Button", "press")
    ]])]]) { _, new in new }, layout: "halves")
  ]]),
  block("Text", "last")
]
check(line(email) == "title band(pair(one|card(press))) last", "the sample")

check(Tree.locate("press", in: email) == Place(slot: "card:blocks", index: 0), "a block deep inside is found")
check(Tree.locate("nobody", in: email) == nil, "an unknown block is not")
check(Tree.holder(of: "pair:right", in: email).map(Tree.id) == "pair", "a column belongs to its columns")

let kinds = ["Text", "Card", "Columns", "Section"]
check(Tree.kinds(kinds, at: "root", in: email) == kinds, "the email takes everything")
check(Tree.kinds(kinds, at: "band:blocks", in: email) == ["Text", "Card", "Columns"], "a section takes no section")
check(Tree.kinds(kinds, at: "pair:left", in: email) == ["Text", "Card"], "a column takes no columns")
check(Tree.kinds(kinds, at: "card:blocks", in: email) == ["Text"], "a card takes single blocks")

check(line(Tree.insert(block("Text", "new"), at: Place(slot: "pair:left", index: 1), in: email))
  == "title band(pair(one new|card(press))) last", "added in a column")
check(line(Tree.insert(block("Card", "new"), at: Place(slot: "card:blocks", index: 0), in: email)) == "refused",
  "a card in a card is refused")
check(line(Tree.insert(block("Text", "new"), at: Place(slot: "gone:blocks", index: 0), in: email)) == "refused",
  "a place somebody took away is refused")

check(line(Tree.move("title", to: Place(slot: "root", index: 3), in: email))
  == "band(pair(one|card(press))) last title", "moved down past the end of its own list")
check(line(Tree.move("last", to: Place(slot: "card:blocks", index: 1), in: email))
  == "title band(pair(one|card(press last)))", "moved into a card")
check(Tree.move("title", to: Place(slot: "root", index: 1), in: email) == nil, "where it already is")
check(Tree.move("pair", to: Place(slot: "card:blocks", index: 0), in: email) == nil, "never into what it holds")
check(Tree.move("band", to: Place(slot: "band:blocks", index: 0), in: email) == nil, "never into itself")

check(line(Tree.step("last", by: -1, in: email)) == "title last band(pair(one|card(press)))", "one up")
check(line(Tree.step("one", by: 1, in: email)) == "title band(pair(|one card(press))) last", "into the next column")
check(line(Tree.step("one", by: -1, in: email)) == "title band(one pair(|card(press))) last", "out of the columns")
check(line(Tree.step("press", by: 1, in: email)) == "title band(pair(one|card() press)) last", "out of the card")
check(line(Tree.step("pair", by: 1, in: email)) == "title band() pair(one|card(press)) last", "out of the section")
check(Tree.step("title", by: -1, in: email) == nil && Tree.step("last", by: 1, in: email) == nil, "the ends are ends")

let near = Tree.inside(near: "last", in: email)
check(near == [Tree.Inside(
  holder: "band", type: "Section", isBelow: false, column: nil, place: Place(slot: "band:blocks", index: 1))],
  "what the block above offers")
let columns = Tree.inside(near: "text", in: [block("Text", "text"), block("Columns", "pair", empty, layout: "thirds")])
check(columns.map(\.column) == [1, 2, 3] && columns.map(\.place.slot) == ["pair:left", "pair:middle", "pair:right"],
  "each column shown")

check(line(Tree.remove("card", in: email)) == "title band(pair(one|)) last", "removed with what it holds")
if let copy = Tree.duplicate("band", in: email) {
  check(copy.content.count == 4 && Tree.id(copy.content[2]) == copy.id && copy.id.hasPrefix("Section-"), "copied after")
  check(Tree.locate("press", in: [copy.content[2]]) == nil, "what a copy holds has names of its own")
} else { check(false, "copied") }

var history = NewsletterHistory()
let start = Date(timeIntervalSince1970: 0)
history.record(.string("a"), source: "title", at: start)
history.record(.string("ab"), source: "title", at: start.addingTimeInterval(0.5))
check(history.past.count == 1, "typing without a pause is one step")
history.record(.string("abc"), source: "title", at: start.addingTimeInterval(3))
history.record(.string("abcd"), source: "last", at: start.addingTimeInterval(3.1))
check(history.past.count == 3, "a pause or another block begins a step")
check(history.undo(from: .string("e")) == .string("abcd") && history.redo(from: .string("abcd")) == .string("e"),
  "there and back")
for number in 0..<100 { history.record(.number(Double(number)), source: nil, at: start) }
check(history.past.count == 40 && history.future.isEmpty, "forty steps are kept")

print("native newsletter: blocks move, nest and undo by the email's rules")
