@testable import NessieUI
import XCTest

final class DiagramLayoutTests: XCTestCase {
  private func layout(
    _ nodes: [String], _ links: [NessieDiagram.Link], direction: NessieDiagram.Direction = .downward,
    groups: [NessieDiagram.Group] = [], within: [String: String] = [:]
  ) -> DiagramLayout {
    let diagram = NessieDiagram(
      "Test", direction: direction, nodes: nodes.map { .init(id: $0, title: $0, group: within[$0]) },
      links: links, groups: groups)
    var sizes = DiagramLayout.Sizes(nodes: [:], labels: [:], groups: [:])
    for node in nodes { sizes.nodes[node] = CGSize(width: 100, height: 40) }
    for (index, link) in links.enumerated() where !link.label.isEmpty {
      sizes.labels[index] = CGSize(width: 60, height: 20)
    }
    return DiagramPlacer.layout(diagram, sizes: sizes)
  }

  private func apart(_ layout: DiagramLayout, file: StaticString = #filePath, line: UInt = #line) {
    let boxes = layout.nodes.sorted { $0.key < $1.key }
    for (index, one) in boxes.enumerated() {
      for other in boxes[(index + 1)...] {
        XCTAssertFalse(one.value.intersects(other.value), "\(one.key) over \(other.key)", file: file, line: line)
      }
    }
  }

  func testArrowsRunInEachDirection() throws {
    for direction in [NessieDiagram.Direction.downward, .upward, .rightward, .leftward] {
      let placed = layout(["a", "b"], [.init("a", "b")], direction: direction)
      let from = try XCTUnwrap(placed.nodes["a"]), into = try XCTUnwrap(placed.nodes["b"])
      let route = try XCTUnwrap(placed.routes.first)
      switch direction {
      case .downward: XCTAssertLessThan(from.maxY, into.minY)
      case .upward: XCTAssertLessThan(into.maxY, from.minY)
      case .rightward: XCTAssertLessThan(from.maxX, into.minX)
      case .leftward: XCTAssertLessThan(into.maxX, from.minX)
      }
      XCTAssertTrue(from.insetBy(dx: -1, dy: -1).contains(route.points[0]))
      XCTAssertTrue(into.insetBy(dx: -1, dy: -1).contains(route.points[route.points.count - 1]))
      XCTAssertEqual(route.points.count % 3, 1)
    }
  }

  func testBranchesStandBesideEachOtherUnderTheirParent() throws {
    let placed = layout(["a", "b", "c"], [.init("a", "b"), .init("a", "c")])
    apart(placed)
    let root = try XCTUnwrap(placed.nodes["a"]), left = try XCTUnwrap(placed.nodes["b"])
    let right = try XCTUnwrap(placed.nodes["c"])
    XCTAssertEqual(left.midY, right.midY)
    XCTAssertEqual(root.midX, (left.midX + right.midX) / 2, accuracy: 0.5)
  }

  func testACircleIsDrawnBothWaysAndNothingOverlaps() {
    let placed = layout(["a", "b", "c"], [.init("a", "b"), .init("b", "a", label: "back"), .init("c", "c")])
    apart(placed)
    XCTAssertEqual(placed.routes.count, 3)
    XCTAssertNotNil(placed.routes.first { $0.link == 1 }?.label)
    // The arrow back starts at the box it leaves, although the layout walked it the other way.
    let back = placed.routes.first { $0.link == 1 }
    XCTAssertEqual(back?.points.first?.y, placed.nodes["b"]?.minY)
    XCTAssertEqual(back?.points.last?.y, placed.nodes["a"]?.maxY)
  }

  func testAGroupHoldsItsNodesAndKeepsOthersOut() throws {
    let placed = layout(
      ["a", "b", "c"], [.init("a", "b"), .init("b", "c"), .init("c", "team")],
      groups: [.init(id: "team", title: "Team"), .init(id: "inner", title: "", parent: "team")],
      within: ["a": "team", "b": "inner"])
    apart(placed)
    let team = try XCTUnwrap(placed.rect(of: "team")), inner = try XCTUnwrap(placed.rect(of: "inner"))
    XCTAssertTrue(team.contains(inner))
    XCTAssertTrue(team.contains(try XCTUnwrap(placed.nodes["a"])))
    XCTAssertTrue(inner.contains(try XCTUnwrap(placed.nodes["b"])))
    XCTAssertFalse(team.intersects(try XCTUnwrap(placed.nodes["c"])))
    XCTAssertEqual(placed.groups.map(\.id), ["team", "inner"])
    XCTAssertEqual(placed.routes.count, 3)
  }

  func testGroupsThatHoldEachOtherAndLinksToNothingAreSurvived() {
    let placed = layout(
      ["a"], [.init("a", "missing"), .init("one", "a")],
      groups: [.init(id: "one", title: "One", parent: "two"), .init(id: "two", title: "Two", parent: "one")],
      within: ["a": "one"])
    XCTAssertNotNil(placed.nodes["a"])
    XCTAssertTrue(placed.routes.isEmpty)
    XCTAssertEqual(layout([], []).size, .zero)
  }

  func testNodesWithoutArrowsStandInRows() {
    let placed = layout((0..<7).map { "n\($0)" }, [])
    apart(placed)
    XCTAssertEqual(Set(placed.nodes.values.map(\.minY)).count, 3)
  }

  func testAnOrderWithFewerCrossingsWins() {
    let placed = layout(["a", "b", "c", "d"], [.init("a", "d"), .init("b", "c")])
    let left = (placed.nodes["a"]?.midX ?? 0) < (placed.nodes["b"]?.midX ?? 0)
    XCTAssertEqual(left, (placed.nodes["d"]?.midX ?? 0) < (placed.nodes["c"]?.midX ?? 0))
  }

  func testAFittedPictureIsNeverLargerThanLifeOrTallerThanACanvas() {
    XCTAssertEqual(DiagramFrame.height(CGSize(width: 100, height: 40), width: 400), 64)
    XCTAssertEqual(DiagramFrame.height(CGSize(width: 752, height: 100), width: 400), 74)
    XCTAssertEqual(DiagramFrame.height(CGSize(width: 100, height: 4000), width: 400), NessieSize.workflowHeight)
  }

  func testOnlyABoxLargeEnoughToTapOpens() {
    let diagram = NessieDiagram("Test", nodes: [.init(id: "a", title: "A", opens: true), .init(id: "b", title: "B")],
                                links: [])
    let placed = DiagramPlacer.layout(diagram, sizes: .init(
      nodes: ["a": CGSize(width: 100, height: 44), "b": CGSize(width: 100, height: 44)], labels: [:], groups: [:]))
    XCTAssertEqual(placed.opening(diagram, at: CGPoint(x: 10, y: 10), zoom: 1), "a")
    XCTAssertNil(placed.opening(diagram, at: CGPoint(x: 10, y: 10), zoom: 0.4))
    XCTAssertNil(placed.opening(diagram, at: CGPoint(x: 130, y: 10), zoom: nil))
  }
}
