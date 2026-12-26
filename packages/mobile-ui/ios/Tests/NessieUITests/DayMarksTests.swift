@testable import NessieUI
import XCTest

final class DayMarksTests: XCTestCase {
  func testShowsThreeAndSaysHowManyMore() {
    let marks = ["One", "Two", "Three", "Four", "Five"].map { NessieDayMark($0) }
    XCTAssertEqual(shownDayMarks(marks).shown, Array(marks.prefix(3)))
    XCTAssertEqual(shownDayMarks(marks).more, 2)
    XCTAssertEqual(shownDayMarks(Array(marks.prefix(3))).more, 0)
    XCTAssertTrue(shownDayMarks([]).shown.isEmpty)
  }
}
