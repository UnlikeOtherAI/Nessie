@testable import NessieUI
import XCTest

final class MediaRulesTests: XCTestCase {
  func testClocksGrowWithTheRecording() {
    XCTAssertEqual(mediaTime(0), "0:00")
    XCTAssertEqual(mediaTime(7.9), "0:07")
    XCTAssertEqual(mediaTime(725), "12:05")
    XCTAssertEqual(mediaTime(3723), "1:02:03")
    XCTAssertEqual(mediaTime(-3), "0:00")
    XCTAssertEqual(mediaTime(.nan), "0:00")
  }

  func testPositionsStayInsideTheRecording() {
    XCTAssertEqual(mediaPosition(-1, length: 60), 0)
    XCTAssertEqual(mediaPosition(75, length: 60), 60)
    XCTAssertEqual(mediaPosition(5, length: 0), 0)
    XCTAssertEqual(mediaPosition(5, length: .infinity), 0)
    XCTAssertEqual(mediaFraction(15, length: 60), 0.25)
    XCTAssertEqual(mediaFraction(15, length: 0), 0)
  }

  func testAFingerOnTheTrackIsAPosition() {
    XCTAssertEqual(mediaPosition(at: 50, width: 200, length: 60), 15)
    XCTAssertEqual(mediaPosition(at: 260, width: 200, length: 60), 60)
    XCTAssertEqual(mediaPosition(at: 50, width: 0, length: 60), 0)
  }

  func testStepsGrowWithTheRecording() {
    XCTAssertEqual(mediaStep(length: 40), 5)
    XCTAssertEqual(mediaStep(length: 1200), 60)
  }

  func testSpeedsAndTimesReadInTheLanguage() {
    XCTAssertEqual(mediaSpeedText(1, locale: Locale(identifier: "en")), "1×")
    XCTAssertEqual(mediaSpeedText(1.25, locale: Locale(identifier: "cs")), "1,25×")
    XCTAssertEqual(mediaSpokenTime(65, locale: Locale(identifier: "en")), "1 minute, 5 seconds")
  }
}
