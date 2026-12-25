@testable import NessieUI
import UIKit
import XCTest

final class StyledTextTests: XCTestCase {
  func testAnEditIsWhatTheKeyboardSaidWhenItLeadsToTheNewText() {
    // Deleting one of two equal letters: the text alone does not say which.
    let typed = TextEdit(range: NSRange(location: 0, length: 1), text: "")
    XCTAssertEqual(TextEdit(from: "aab", to: "ab", typed: typed), typed)
    XCTAssertEqual(TextEdit(from: "aab", to: "ab"), TextEdit(range: NSRange(location: 1, length: 1), text: ""))
    // Autocorrection changed something else than the last key.
    XCTAssertEqual(
      TextEdit(from: "teh end", to: "the end", typed: TextEdit(range: NSRange(location: 7, length: 0), text: "x")),
      TextEdit(range: NSRange(location: 1, length: 2), text: "he"))
  }

  func testAnEditNeverSplitsACharacter() {
    let edit = TextEdit(from: "a👍b", to: "a👎b")
    XCTAssertEqual(edit, TextEdit(range: NSRange(location: 1, length: 2), text: "👎"))
  }

  @MainActor
  func testRunsAreDrawnInTheirStyles() {
    let runs = [
      NessieRichRun("plain "), NessieRichRun("both", bold: true, italic: true),
      NessieRichRun("gone", strike: true, underline: true)
    ]
    let text = runs.attributed(.body, palette: NessieTheme.light.content, size: .large)
    XCTAssertEqual(text.string, "plain bothgone")
    let font = text.attribute(.font, at: 7, effectiveRange: nil) as? UIFont
    XCTAssertEqual(font?.fontDescriptor.symbolicTraits.contains([.traitBold, .traitItalic]), true)
    XCTAssertNotNil(text.attribute(.strikethroughStyle, at: 11, effectiveRange: nil))
    XCTAssertNotNil(text.attribute(.underlineStyle, at: 11, effectiveRange: nil))
    XCTAssertNil(text.attribute(.underlineStyle, at: 0, effectiveRange: nil))
  }
}
