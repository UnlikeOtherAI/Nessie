import XCTest
@testable import NessieUI

final class AnnotatedTextTests: XCTestCase {
  func testAMarkKeepsToTheTextItStandsIn() {
    XCTAssertEqual(NSRange(location: 2, length: 3).within(10), NSRange(location: 2, length: 3))
    XCTAssertEqual(NSRange(location: 8, length: 9).within(10), NSRange(location: 8, length: 2))
    XCTAssertEqual(NSRange(location: -2, length: 5).within(10), NSRange(location: 0, length: 3))
    XCTAssertNil(NSRange(location: 10, length: 3).within(10))
    XCTAssertNil(NSRange(location: 4, length: 0).within(10))
  }
}
