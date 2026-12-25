@testable import NessieUI
import XCTest

final class WorkflowViewportTests: XCTestCase {
  func testDropIncludesTheOutsideOfTheInputDotAndTheCard() {
    let node = NessieWorkflowNode(id: "sort", position: CGPoint(x: -50, y: 40), title: "Sort")
    let inlet = node.anchor(nil)
    XCTAssertTrue(node.acceptsDrop(CGPoint(x: inlet.x - 2, y: inlet.y)))
    XCTAssertTrue(node.acceptsDrop(CGPoint(x: inlet.x + 50, y: inlet.y)))
    XCTAssertFalse(node.acceptsDrop(CGPoint(x: inlet.x - NessieSize.touchTarget, y: inlet.y)))
    let trigger = NessieWorkflowNode(id: "start", position: node.position, title: "Start", input: false)
    XCTAssertFalse(trigger.acceptsDrop(inlet))
  }

  func testPanningAndScalingKeepTheAnchorStationary() {
    let camera = WorkflowViewport(zoom: 0.5, offset: CGPoint(x: 14, y: 23))
    let screen = CGPoint(x: 28, y: 36)
    let point = camera.world(screen)
    XCTAssertEqual(point, CGPoint(x: 28, y: 26))
    XCTAssertEqual(camera.scaled(4, around: screen).zoom, 2)
    XCTAssertEqual(camera.scaled(0, around: screen).zoom, 0.2)
    XCTAssertEqual(camera.scaled(1, around: screen).screen(point), screen)
  }

  func testFitIncludesBranchesAndNegativeCoordinates() {
    let node = NessieWorkflowNode(id: "sort", position: CGPoint(x: -304, y: -80), title: "Sort",
                                  ports: ["Left", "Right"])
    let size = CGSize(width: 400, height: 300)
    XCTAssertEqual(WorkflowViewport.fit([], size: size).zoom, 1)
    let fit = WorkflowViewport.fit([node], size: size)
    XCTAssertEqual(fit.zoom, 1)
    XCTAssertEqual(fit.screen(CGPoint(x: node.bounds.midX, y: node.bounds.midY)), CGPoint(x: 200, y: 150))
    XCTAssertEqual(node.anchor(1).y - node.anchor(0).y, NessieSize.workflowPort)
    XCTAssertEqual(WorkflowViewport.fit([node], size: CGSize(width: 80, height: 60)).zoom, 0.2)
  }
}
