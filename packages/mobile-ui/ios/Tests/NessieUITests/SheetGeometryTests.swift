@testable import NessieUI
import XCTest

final class SheetGeometryTests: XCTestCase {
  func testColumnNamesGoOnAfterZAndZZ() {
    let names = [1, 26, 27, 52, 702, 703, 16384].map(NessieSheetCell.columnName)
    XCTAssertEqual(names, ["A", "Z", "AA", "AZ", "ZZ", "AAA", "XFD"])
    XCTAssertEqual(NessieSheetRange(top: 9, left: 3, bottom: 4, right: 2).name, "B4:C9")
    XCTAssertEqual(NessieSheetRange(NessieSheetCell(row: 4, column: 2)).name, "B4")
  }

  func testAnAxisAddsUpDifferentAndHiddenSizes() {
    let axis = NessieSheetAxis(
      count: 10_000, standard: 20,
      runs: [.init(start: 5, end: 6, size: 0), .init(start: 3, end: 3, size: 50)])
    XCTAssertEqual([1, 3, 4, 5, 7, 8].map(axis.offset), [0, 40, 90, 110, 110, 130])
    XCTAssertEqual(axis.length, 9_997 * 20 + 50)
    XCTAssertEqual([0, 39, 40, 89, 90, 110, 129, 130].map { axis.index(at: $0) }, [1, 2, 3, 3, 4, 7, 7, 8])
    XCTAssertEqual(axis.index(at: axis.length + 500), 10_000)
    XCTAssertEqual(axis.size(of: 5), 0)
    XCTAssertEqual(axis.step(from: 4, by: 1), 7)
    XCTAssertEqual(axis.step(from: 7, by: -1), 4)
    XCTAssertEqual(axis.step(from: 1, by: -1), 1)
  }

  private func sheet(frozen: Int = 0, scroll: CGPoint = .zero) -> SheetViewport {
    SheetViewport(
      rows: NessieSheetAxis(count: 10_000, standard: 20, frozen: frozen),
      columns: NessieSheetAxis(count: 20, standard: 100, frozen: frozen),
      size: CGSize(width: 340, height: 230), headings: CGSize(width: 40, height: 30), scroll: scroll)
  }

  func testOnlyWhatIsOnTheScreenIsDrawn() {
    let view = sheet(scroll: CGPoint(x: 150, y: 100_010))
    XCTAssertEqual(view.panes.count, 1)
    XCTAssertEqual(view.shown, [NessieSheetRange(top: 5001, left: 2, bottom: 5011, right: 5)])
  }

  func testFrozenRowsAndColumnsStayWhileTheRestMoves() {
    let view = sheet(frozen: 1, scroll: CGPoint(x: 100, y: 200))
    XCTAssertEqual(view.panes.count, 4)
    XCTAssertEqual(view.hit(CGPoint(x: 45, y: 35)), .cell(NessieSheetCell(row: 1, column: 1)))
    XCTAssertEqual(view.hit(CGPoint(x: 145, y: 55)), .cell(NessieSheetCell(row: 12, column: 3)))
    XCTAssertEqual(view.hit(CGPoint(x: 145, y: 5)), .column(3))
    XCTAssertEqual(view.hit(CGPoint(x: 5, y: 55)), .row(12))
    XCTAssertEqual(view.hit(CGPoint(x: 5, y: 5)), .corner)
  }

  func testFrozenColumnsWiderThanTheScreenLeaveRoomToScroll() {
    let view = sheet(frozen: 9)
    XCTAssertEqual(view.frozenColumns, 2)
    XCTAssertEqual(view.frozenRows, 6)
  }

  func testRevealingMovesAsLittleAsPossible() {
    let view = sheet(frozen: 1, scroll: CGPoint(x: 100, y: 200))
    XCTAssertEqual(view.revealing(NessieSheetCell(row: 13, column: 3)), CGPoint(x: 100, y: 200))
    XCTAssertEqual(view.revealing(NessieSheetCell(row: 5, column: 2)), CGPoint(x: 0, y: 60))
    XCTAssertEqual(view.revealing(NessieSheetCell(row: 30, column: 5)), CGPoint(x: 200, y: 400))
    XCTAssertEqual(view.revealing(NessieSheetCell(row: 1, column: 3)), CGPoint(x: 100, y: 200))
  }

  func testHandlesSitOnTheCornersAndLeaveWithThem() {
    let range = NessieSheetRange(top: 2, left: 1, bottom: 3, right: 2)
    XCTAssertEqual(sheet().handles(range).first, CGPoint(x: 40, y: 50))
    XCTAssertEqual(sheet().handles(range).last, CGPoint(x: 240, y: 90))
    let away = sheet(scroll: CGPoint(x: 0, y: 500)).handles(range)
    XCTAssertNil(away.first)
    XCTAssertNil(away.last)
    let whole = sheet().handles(NessieSheetRange(top: 1, left: 2, bottom: 10_000, right: 2))
    XCTAssertNil(whole.last)
    XCTAssertEqual(sheet().edge(ofColumn: 2), 240)
    XCTAssertNil(sheet(scroll: CGPoint(x: 300, y: 0)).edge(ofColumn: 2))
  }

  func testALineOfTotalsTakesItsRoomFromTheRows() {
    var view = sheet(frozen: 1)
    view.footing = 30
    XCTAssertEqual(view.shown.first?.bottom, 9)
    XCTAssertEqual(view.hit(CGPoint(x: 145, y: 205)), .footing(2))
    XCTAssertEqual(view.hit(CGPoint(x: 5, y: 205)), .footing(0))
    XCTAssertEqual(view.hit(CGPoint(x: 145, y: 195)), .cell(NessieSheetCell(row: 9, column: 2)))
    XCTAssertEqual(view.nearest(CGPoint(x: 145, y: 229)).row, 9)
    XCTAssertEqual(view.furthest.y, 10_000 * 20 + 30 + 30 - 230)
  }

  func testAColumnIsHeldByItsNearestEdge() {
    let view = sheet(frozen: 1, scroll: CGPoint(x: 50, y: 0))
    XCTAssertEqual(view.column(withEdgeAt: 145, reach: 22), 1)
    XCTAssertEqual(view.column(withEdgeAt: 185, reach: 22), 2)
    XCTAssertNil(view.column(withEdgeAt: 240, reach: 22))
  }

  func testAFieldStaysInsideTheSheetAndGrowsAwayFromItsEnd() {
    let clip = CGRect(x: 40, y: 30, width: 300, height: 200)
    let high = SheetPlace(frame: CGRect(x: 280, y: 50, width: 60, height: 44), clip: clip)
    XCTAssertEqual(high.field, CGRect(x: 120, y: 50, width: 220, height: 44))
    XCTAssertFalse(high.growsUp)
    let low = SheetPlace(frame: CGRect(x: 40, y: 180, width: 260, height: 44), clip: clip)
    XCTAssertEqual(low.field, low.frame)
    XCTAssertTrue(low.growsUp)
  }
}
