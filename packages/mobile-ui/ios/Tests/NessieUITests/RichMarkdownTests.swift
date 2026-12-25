@testable import NessieUI
import SwiftUI
import XCTest

final class RichMarkdownTests: XCTestCase {
  @MainActor
  func testSelectionMapsToSecondOccurrenceAndPreservesMarkdown() {
    let model = NessieRichMarkdown("teď **teď**\n![Logo](https://example.com/logo.png)")
    XCTAssertEqual(model.rendered.string, "teď teď\nLogo")
    let selection = model.sourceRange(NSRange(location: 4, length: 3))
    XCTAssertEqual(model.source.substring(with: selection), "teď")
    let edit = model.literalEdit(NSRange(location: 4, length: 3), input: "🙂", marker: "**")
    XCTAssertEqual(
      model.source.replacingCharacters(in: edit.range, with: edit.text),
      "teď **🙂**\n![Logo](https://example.com/logo.png)")
  }

  @MainActor
  func testLiteralEditsPreserveWrappersAndKeepCodeVerbatim() {
    let model = NessieRichMarkdown("**abc** *def*")
    let edit = model.literalEdit(NSRange(location: 1, length: 5), input: "!", marker: nil)
    XCTAssertEqual(model.source.replacingCharacters(in: edit.range, with: edit.text), "**a**!*f*")
    let marked = model.literalEdit(NSRange(location: 1, length: 5), input: "!", marker: "**")
    XCTAssertEqual(model.source.replacingCharacters(in: marked.range, with: marked.text), "**a**__!__*f*")
    let code = NessieRichMarkdown("`ab`")
    let literal = code.literalEdit(NSRange(location: 1, length: 0), input: "`", marker: nil)
    XCTAssertEqual(code.source.replacingCharacters(in: literal.range, with: literal.text), "``a`b``")
  }

  /// Types character by character, as a person does.
  @MainActor
  private func typed(_ text: String, into source: String = "", at caret: Int? = nil) -> String {
    var model = NessieRichMarkdown(source)
    var place = caret ?? model.visible.count
    for character in text {
      let edit = model.literalEdit(NSRange(location: place, length: 0), input: String(character), marker: nil)
      model = NessieRichMarkdown(model.source.replacingCharacters(in: edit.range, with: edit.text))
      place = model.displayOffset(edit.caret)
    }
    return model.source as String
  }

  @MainActor
  func testOrdinaryPunctuationIsStoredAsTyped() {
    for text in ["Hello. Nice e-mail!", "first_name+tag@example.com", "3.50 (net) | 5 > 4 #tag", "[sic] a~b",
      "https://example.com/_a_/b-c.html?x=1&y=2#top"] {
      XCTAssertEqual(typed(text), text)
    }
  }

  @MainActor
  func testFormattingCharactersReadAsTyped() {
    let cases = ["- item": "\\- item", "1. item": "1\\. item", "-5": "-5", "3.5": "3.5", "# a": "\\# a", "> a": "\\> a",
      "*a*": "\\*a\\*", "_a_": "\\_a_", "~~a~~": "~\\~a~\\~", "[a](b)": "[a]\\(b)", "&amp;": "&amp\\;", "---": "\\---",
      "a\n- b": "a\n\\- b"]
    for (text, source) in cases {
      XCTAssertEqual(typed(text), source)
      XCTAssertEqual(NessieRichMarkdown(source).rendered.string, text)
      XCTAssertEqual(NessieRichMarkdown.plainText(source), text)
    }
  }

  @MainActor
  func testAnEditThatMakesAListEscapesItAndARealListStays() {
    XCTAssertEqual(typed(" ", into: "-a", at: 1), "\\- a")
    XCTAssertEqual(typed("b", into: "- a"), "- ab")
    XCTAssertEqual(typed("\n", into: "- a", at: 0), "\n- a")
    XCTAssertEqual(typed("x", into: "\\- a", at: 0), "x\\- a")
  }

  @MainActor
  func testWordsAfterFormattingJoinItAndSpacesStandOutside() {
    XCTAssertEqual(typed("c", into: "**ab** d", at: 2), "**abc** d")
    XCTAssertEqual(typed("c", into: "[ab](https://example.com)"), "[ab](https://example.com)c")
    let model = NessieRichMarkdown("**ab**")
    let edit = model.literalEdit(NSRange(location: 2, length: 0), input: " ", marker: nil)
    XCTAssertEqual(model.source.replacingCharacters(in: edit.range, with: edit.text), "**ab** ")
    XCTAssertEqual(edit.continues, "**")
    let off = model.literalEdit(NSRange(location: 2, length: 0), input: "c", marker: "**")
    XCTAssertEqual(model.source.replacingCharacters(in: off.range, with: off.text), "**ab**c")
  }

  @MainActor
  func testCommandsWorkOnTheSelectedWords() {
    func applied(_ kind: String, _ source: String, _ from: Int, _ length: Int) -> String? {
      NessieRichMarkdown(source).apply(kind, NSRange(location: from, length: length))?.source
    }
    XCTAssertEqual(applied("bold", "one two", 4, 3), "one **two**")
    XCTAssertEqual(applied("bold", "**abc**", 1, 1), "**a**b**c**")
    XCTAssertEqual(applied("bold", "**a** b", 0, 3), "**a b**")
    XCTAssertEqual(applied("bold", "**a**b", 1, 1), "**ab**")
    XCTAssertEqual(applied("italic", "**ab**", 0, 2), "**_ab_**")
    XCTAssertEqual(applied("bold", "a\nb", 0, 3), "**a**\n**b**")
    XCTAssertEqual(applied("inlineCode", "a\\*b", 0, 3), "`a*b`")
    XCTAssertNil(applied("bold", "ab", 1, 0))
    XCTAssertEqual(NessieRichMarkdown("a **b**").active(NSRange(location: 2, length: 1)), ["bold"])
    XCTAssertEqual(NessieRichMarkdown("a **b** c").active(NSRange(location: 2, length: 0)), [])
    XCTAssertEqual(NessieRichMarkdown("a **b** c").active(NSRange(location: 3, length: 0)), ["bold"])
  }

  @MainActor
  func testPlainTextKeepsWordsAddressesAndPictures() {
    let picture = "![Logo](https://example.com/logo.png)"
    XCTAssertEqual(
      NessieRichMarkdown.plainText("## Plan\n**Hi** [us](https://example.com)\n- a\n" + picture),
      "Plan\nHi us (https://example.com)\n- a\n" + picture)
    let words = "- 5 * 3 " + picture + "\n1. [x](y)"
    XCTAssertEqual(NessieRichMarkdown.markdown(words), "\\- 5 \\* 3 " + picture + "\n1\\. [x\\]\\(y)")
    XCTAssertEqual(NessieRichMarkdown.plainText(NessieRichMarkdown.markdown(words)), words)
  }

  @MainActor
  func testTextFollowsTheSizeOfItsEnvironment() {
    func points(_ size: DynamicTypeSize, at offset: Int) -> CGFloat? {
      let text = NessieRichMarkdown("## Plan\nabc", size: size).rendered
      return (text.attribute(.font, at: offset, effectiveRange: nil) as? UIFont)?.pointSize
    }
    for offset in [0, 6] {
      XCTAssertLessThan(points(.small, at: offset) ?? 0, points(.xxxLarge, at: offset) ?? 0)
    }
  }

  func testLinkDestinationPolicy() {
    XCTAssertNil(NessieRichMarkdown.link("https://user@example.com"))
    XCTAssertNil(NessieRichMarkdown.link("javascript:alert(1)"))
    XCTAssertNotNil(NessieRichMarkdown.link("mailto:ana@example.com"))
  }
}
