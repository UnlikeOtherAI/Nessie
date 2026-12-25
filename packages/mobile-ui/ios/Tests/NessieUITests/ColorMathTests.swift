import XCTest

@testable import NessieUI

final class ColorMathTests: XCTestCase {
  func testHexIsWrittenOneWayAndAnythingElseIsRefused() {
    XCTAssertEqual(NessieColorMath.normalise(" ABC "), "#aabbcc")
    XCTAssertEqual(NessieColorMath.normalise("#2563EB"), "#2563eb")
    for text in ["", "#", "#12", "#12345", "#1234567", "blue", "#gggggg"] {
      XCTAssertNil(NessieColorMath.normalise(text), text)
    }
  }

  func testAColourSurvivesTheTripThroughHSL() {
    for hex in ["#000000", "#ffffff", "#808080", "#2563eb", "#eb9742", "#54b87a", "#d57578"] {
      XCTAssertEqual(NessieColorMath.hex(NessieColorMath.hsl(hex)), hex)
    }
  }

  func testContrastRunsFromOneToTwentyOne() {
    XCTAssertEqual(NessieColorMath.contrast("#000000", "#ffffff"), 21, accuracy: 0.001)
    XCTAssertEqual(NessieColorMath.contrast("#2563eb", "#2563eb"), 1, accuracy: 0.001)
  }
}
