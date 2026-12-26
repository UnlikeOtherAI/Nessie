@testable import NessieUI
import XCTest

final class ChartLayoutTests: XCTestCase {
  func testTicksAreRoundAndKeepZeroInRange() {
    XCTAssertEqual(chartTicks([6]), [0, 2, 4, 6])
    XCTAssertEqual(chartTicks([-2, 6]), [-2, 0, 2, 4, 6])
    XCTAssertEqual(chartTicks([]), [0, 0.25, 0.5, 0.75, 1])
    XCTAssertEqual(chartPosition(0, low: -2, high: 6), 0.75)
  }

  func testStacksSeriesAndKeepsGaps() {
    let layers = chartLayers([[1, nil, 3], [2, 2, nil]], count: 3, stacked: true)
    XCTAssertEqual(layers[1].base, [1, 0, 3])
    XCTAssertEqual(layers[1].top, [3, 2, nil])
    XCTAssertEqual(chartRuns(layers[0].top), [[0], [2]])
  }

  func testNamesEndsAndPlacesBetween() {
    XCTAssertEqual(chartLabelSlots(3, limit: 4), [0, 1, 2])
    XCTAssertEqual(chartLabelSlots(10, limit: 4), [0, 3, 6, 9])
    XCTAssertEqual(chartNearest(0.6, positions: [0, 0.5, 1]), 1)
  }

  func testANameStandsUnderItsPlaceOrNowhere() {
    let starts = chartNameStarts(centres: [4, 60, 200, 296], widths: [30, 30, 30, 30], across: 300, gap: 8)
    XCTAssertEqual(starts, [0, 45, 185, 270])
    XCTAssertEqual(
      chartNameStarts(centres: [4, 20, 250, 296], widths: [30, 30, 30, 30], across: 300, gap: 8), [0, nil, nil, 270])
    XCTAssertEqual(chartNameStarts(centres: [50], widths: [30], across: 100, gap: 8), [35])
    XCTAssertEqual(chartNameStarts(centres: [], widths: [], across: 100, gap: 8), [])
  }

  func testBarsRunFromZeroAndSectorsFillTheRing() {
    let bar = chartBar(base: 0, value: -2, low: -2, high: 6)
    XCTAssertEqual(bar.start, 0)
    XCTAssertEqual(bar.length, 0.25)
    XCTAssertEqual(chartSectors([1, -1, 3]).map(\.sweep), [90, 0, 270])
  }

  func testArrangeRulesPushAndSettle() {
    let items = [
      NessieArrangeItem(id: "one", title: "One", column: 0, row: 0, width: 4, height: 6),
      NessieArrangeItem(id: "two", title: "Two", column: 0, row: 6, width: 4, height: 6)
    ]
    let raised = arrangeStepped(items, id: "two", step: .up, columns: 4)
    XCTAssertEqual(raised.map(\.row), [6, 0])
    XCTAssertEqual(arrangeStepped(raised, id: "two", step: .down, columns: 4).map(\.row), [0, 6])
    XCTAssertEqual(arrangeDropped(items, id: "one", column: 0, row: 10, columns: 4).map(\.row), [6, 0])
    let three = items + [
      NessieArrangeItem(id: "three", title: "Three", column: 0, row: 12, width: 4, height: 6)
    ]
    XCTAssertEqual(arrangeDropped(three, id: "one", column: 0, row: 8, columns: 4).map(\.row), [6, 0, 12])
    XCTAssertEqual(arrangeDropped(three, id: "one", column: 0, row: 2, columns: 4), three)
    XCTAssertEqual(arrangeResized(items, id: "one", width: 9, height: 8, columns: 4).map(\.row), [0, 8])
  }
}
