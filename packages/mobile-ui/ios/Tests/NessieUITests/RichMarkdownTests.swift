@testable import NessieUI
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
    XCTAssertEqual(model.source.replacingCharacters(in: edit.range, with: edit.text), "**a**\\!*f*")
    let code = NessieRichMarkdown("`ab`")
    let literal = code.literalEdit(NSRange(location: 1, length: 0), input: "`", marker: nil)
    XCTAssertEqual(code.source.replacingCharacters(in: literal.range, with: literal.text), "``a`b``")
  }

  func testLinkDestinationPolicy() {
    XCTAssertNil(NessieRichMarkdown.link("https://user@example.com"))
    XCTAssertNil(NessieRichMarkdown.link("javascript:alert(1)"))
    XCTAssertNotNil(NessieRichMarkdown.link("mailto:ana@example.com"))
  }
}
