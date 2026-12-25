import XCTest
@testable import NessieUI

final class TextDiffTests: XCTestCase {
  private let names = NessieTextDiffNames(removed: "Removed", added: "Added", formatting: "Formatting")

  private func shown(_ changes: [(NessieTextChange.Kind, String)]) -> [String] {
    TextDiffLine.lines(changes.map { NessieTextChange($0.0, NessieRichRun($0.1)) }).map { line in
      line.parts.map { part in
        let sign = part.kind == .removed ? "−" : part.kind == .added ? "+" : part.kind == .formatting ? "~" : ""
        return (part.isSigned ? sign : "") + part.run.text
      }.joined(separator: "|")
    }
  }

  func testASignStandsOnceBeforeAPassage() {
    XCTAssertEqual(
      shown([(.same, "Due "), (.removed, "Monday"), (.added, "Tuesday"), (.same, " noon")]),
      ["Due |−Monday|+Tuesday| noon"])
    XCTAssertEqual(shown([(.added, "one"), (.same, " "), (.added, "two")]), ["+one| |two"])
    XCTAssertEqual(shown([(.added, "one"), (.same, " or "), (.added, "two")]), ["+one| or |+two"])
  }

  func testEachLineOfAPassageHasItsSign() {
    XCTAssertEqual(shown([(.same, "a\n"), (.added, "b\nc\n"), (.same, "d")]), ["a", "+b", "+c", "d"])
  }

  func testAChangedLineBreakIsShownWhereNoWordShowsIt() {
    XCTAssertEqual(shown([(.same, "a"), (.added, "\n"), (.same, "b")]), ["a|+↵", "b"])
    XCTAssertEqual(shown([(.removed, "a\n\n"), (.same, "b")]), ["−a", "−↵", "b"])
    XCTAssertEqual(shown([(.same, "a\n\nb")]), ["a", "", "b"])
  }

  func testAScreenReaderHearsWhatHappenedToEachPassage() {
    let changes: [NessieTextChange] = [
      .init(.same, NessieRichRun("Due ")), .init(.removed, NessieRichRun("Monday")),
      .init(.added, NessieRichRun("Tuesday")), .init(.same, NessieRichRun(" ")),
      .init(.added, NessieRichRun("noon")), .init(.added, NessieRichRun("\n"))
    ]
    XCTAssertEqual(
      TextDiffLine.lines(changes).map { $0.spoken(names) }, ["Due, Removed: Monday, Added: Tuesday noon"])
    XCTAssertEqual(
      TextDiffLine.lines([.init(.added, NessieRichRun("\n"))]).map { $0.spoken(names) }, ["Added"])
  }
}
