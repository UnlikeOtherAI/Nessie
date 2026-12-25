import CoreGraphics
import XCTest

@testable import NessieUI

final class MarkTests: XCTestCase {
  func testEveryLayerOfEveryMarkIsReadAndStaysNearItsBox() {
    for name in NessieMarkName.allCases {
      for layer in name.layers {
        let read = NessieVectorPath(layer.path)
        XCTAssertTrue(read.isComplete, "\(name.rawValue) has a path that cannot be read")
        let path = read.cgPath
        // A stroked line may run half its width outside the box.
        let room = name.box.insetBy(dx: -name.box.width * 0.1, dy: -name.box.height * 0.1)
        XCTAssertTrue(room.contains(path.boundingBoxOfPath), "\(name.rawValue) \(path.boundingBoxOfPath)")
      }
    }
  }

  func testCoordinatesMayRunTogether() {
    let path = NessieVectorPath("M1 1h2v2H1zm10 0l.5.5-1-1")
    XCTAssertTrue(path.isComplete)
    XCTAssertEqual(path.cgPath.boundingBoxOfPath, CGRect(x: 1, y: 0.5, width: 10.5, height: 2.5))
  }

  func testAnArcWithPackedFlagsDrawsItsHalfCircle() {
    let box = NessieVectorPath("M0 0a5 5 0 0110 0").cgPath.boundingBoxOfPath
    XCTAssertEqual(box.minY, -5, accuracy: 0.05)
    XCTAssertEqual(box.width, 10, accuracy: 0.05)
  }

  func testWhatIsNotAPathIsRefused() {
    XCTAssertFalse(NessieVectorPath("10 10").isComplete)
    XCTAssertFalse(NessieVectorPath("M1").isComplete)
  }
}
