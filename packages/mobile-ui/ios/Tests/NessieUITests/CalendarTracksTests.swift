@testable import NessieUI
import XCTest

final class CalendarTracksTests: XCTestCase {
  func testSeparatesOverlapsAndReusesTrackAtTouchingEndpoint() {
    let tracks = calendarTracks([
      NessieCalendarBlock(NessieCalendarSpan(0.5, 1), label: "Later"),
      NessieCalendarBlock(NessieCalendarSpan(0.25, 0.75), label: "Overlap"),
      NessieCalendarBlock(NessieCalendarSpan(-0.125, 0.5), label: "First"),
      NessieCalendarBlock(NessieCalendarSpan(1, 1.2), label: "Outside"),
      NessieCalendarBlock(NessieCalendarSpan(.nan, 0.5), label: "Invalid"),
      NessieCalendarBlock(NessieCalendarSpan(0.5, 0.5), label: "Empty")
    ])
    XCTAssertEqual(tracks.map { $0.map(\.label) }, [["First", "Later"], ["Overlap"]])
    XCTAssertEqual(tracks.first?.first?.span.start, -0.125)
  }
}
