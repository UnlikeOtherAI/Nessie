@testable import NessieUI
import XCTest

final class VectorDocumentTests: XCTestCase {
  private func read(_ inside: String, _ page: String = "viewBox='0 0 100 100'") throws -> NessieVectorDocument {
    try XCTUnwrap(NessieVectorDocument(
      Data("<svg xmlns='http://www.w3.org/2000/svg' \(page)>\(inside)</svg>".utf8)))
  }

  private func shapes(_ items: [VectorItem]) -> [VectorShape] {
    items.flatMap { item -> [VectorShape] in
      switch item {
      case .shape(let shape): return [shape]
      case .group(let group): return shapes(group.items)
      default: return []
      }
    }
  }

  private func end(_ text: String) -> CGPoint { NessieVectorPath(text).ends().last?.at ?? .zero }

  func testPathsReadEveryLetterAndStopAtAMistake() {
    XCTAssertTrue(NessieVectorPath("M0 0h10v10H0z").isComplete)
    XCTAssertEqual(end("M0 50 Q 25 10 50 50 T 100 50"), CGPoint(x: 100, y: 50))
    XCTAssertEqual(end("m10,10c5,5 10,5 20,0"), CGPoint(x: 30, y: 10))
    XCTAssertEqual(end("M0 0a10 10 0 0120 0"), CGPoint(x: 20, y: 0))
    let broken = NessieVectorPath("M0 0L10 10 B 3")
    XCTAssertFalse(broken.isComplete)
    XCTAssertEqual(broken.ends().last?.at, CGPoint(x: 10, y: 10))
    XCTAssertFalse(NessieVectorPath("L10 10").isComplete)
  }

  func testAnArcBulgesTheWayItSweeps() {
    XCTAssertEqual(NessieVectorPath("M0 0A10 10 0 0 1 20 0").bounds.minY, -10, accuracy: 0.05)
    XCTAssertEqual(NessieVectorPath("M0 0A10 10 0 0 0 20 0").bounds.maxY, 10, accuracy: 0.05)
    // Radii too short to reach grow until they do.
    XCTAssertEqual(NessieVectorPath("M20 0A5 5 0 0 1 80 0").bounds.minY, -30, accuracy: 0.1)
  }

  func testColoursReadTheirForms() {
    let red = VectorColor(red: 1, green: 0, blue: 0)
    XCTAssertEqual(VectorColor.read("red"), red)
    XCTAssertEqual(VectorColor.read("#f00"), red)
    XCTAssertEqual(VectorColor.read("#ff000080")?.alpha ?? 0, 0.5, accuracy: 0.01)
    XCTAssertEqual(VectorColor.read("hsl(240, 100%, 50%)"), VectorColor(red: 0, green: 0, blue: 1))
    XCTAssertEqual(VectorColor.read("rgb(0 0 0 / 50%)")?.alpha, 0.5)
    XCTAssertNil(VectorColor.read("nonsense"))
    XCTAssertNil(VectorColor.read("#ggg"))
  }

  func testTransformsApplyFromTheInsideOut() {
    let moved = CGPoint(x: 1, y: 2).applying(VectorTransform.read("translate(10 20) scale(2)"))
    XCTAssertEqual(moved, CGPoint(x: 12, y: 24))
    let turned = CGPoint.zero.applying(VectorTransform.read("rotate(90 5 5)"))
    XCTAssertEqual(turned.x, 10, accuracy: 0.001)
    XCTAssertEqual(turned.y, 0, accuracy: 0.001)
    let fitted = VectorTransform.fit(
      CGRect(x: 0, y: 0, width: 10, height: 10), into: CGRect(x: 0, y: 0, width: 100, height: 50), nil)
    XCTAssertEqual(CGPoint.zero.applying(fitted), CGPoint(x: 25, y: 0))
  }

  func testAPageFillsItsFrameWhereItAsksTo() throws {
    let page = CGRect(x: 0, y: 0, width: 10, height: 10)
    let asked = try read("", "viewBox='0 0 10 10' preserveAspectRatio='xMidYMid slice'")
    let filled = VectorTransform.fit(page, into: CGRect(x: 0, y: 0, width: 100, height: 50), asked.ratio)
    XCTAssertEqual(CGPoint.zero.applying(filled), CGPoint(x: 0, y: -25))
    XCTAssertNil(try read("").ratio)
  }

  func testStyleGoesFromAttributeToRuleToInline() throws {
    let drawn = try read("""
      <style>.a{fill:#00f} #b{fill:lime} rect{fill:yellow}</style><g fill='red'><path d='M0 0h1'/>
      <rect width='1' height='1'/><rect class='a' width='1' height='1'/>
      <rect id='b' class='a' width='1' height='1'/><rect style='fill:white' width='1' height='1'/></g>
      """)
    let wanted = ["red", "yellow", "blue", "lime", "white"].compactMap(VectorColor.read)
    XCTAssertEqual(shapes(drawn.items).map(\.fill), wanted.map { .color($0) })
  }

  func testReferencesAreFollowedOnce() throws {
    let drawn = try read("<defs><g id='x'><rect width='5' height='5'/></g></defs><use href='#x' x='10' y='20'/>")
    XCTAssertEqual(VectorItem.bounds(drawn.items), CGRect(x: 10, y: 20, width: 5, height: 5))
    XCTAssertTrue(drawn.isComplete)
    let endless = try read("<g id='x'><rect width='5' height='5'/><use href='#x'/></g>")
    XCTAssertFalse(endless.isComplete)
    XCTAssertEqual(shapes(endless.items).count, 2)
  }

  func testGradientsTakeWhatTheyReferTo() throws {
    let drawn = try read("""
      <linearGradient id='a'><stop offset='0' stop-color='red'/><stop offset='100%' stop-opacity='.5'/>
      </linearGradient><linearGradient id='b' href='#a' x2='0' y2='1'/>
      <rect width='9' height='9' fill='url(#b)'/>
      """)
    guard case .gradient(let gradient)? = shapes(drawn.items).first?.fill else { return XCTFail("no gradient") }
    XCTAssertEqual(gradient.stops.map(\.offset), [0, 1])
    XCTAssertEqual(gradient.into, CGPoint(x: 0, y: 1))
    XCTAssertTrue(gradient.boxed)
  }

  func testWordsKeepTheirPlacesAndOneSpaceBetween() throws {
    let drawn = try read("""
      <text x='5' y='9' text-anchor='middle'>
        Hello <tspan font-weight='bold'>big</tspan><tspan x='5' dy='1.2em'>world</tspan></text>
      """)
    guard case .words(let words)? = drawn.items.first else { return XCTFail("no words") }
    XCTAssertEqual(words.runs.map(\.text), ["Hello ", "big", "world"])
    XCTAssertEqual(words.runs.map(\.across), [5, nil, 5])
    XCTAssertEqual(words.runs[2].shift.height, 19.2, accuracy: 0.01)
    XCTAssertEqual(words.runs[1].weight, 700)
  }

  func testArrowHeadsPointTheWayTheLineRuns() throws {
    let drawn = try read("""
      <marker id='m' orient='auto'><path d='M0 0h1'/></marker>
      <path d='M0 0V10' stroke='red' marker-end='url(#m)'/>
      """)
    guard case .group(let head)? = drawn.items.last else { return XCTFail("no head") }
    let tip = CGPoint(x: 1, y: 0).applying(head.transform)
    XCTAssertEqual(tip.x, 0, accuracy: 0.001)
    XCTAssertEqual(tip.y, 11, accuracy: 0.001)
  }

  func testWhatIsLeftOutIsSaid() throws {
    XCTAssertTrue(try read("<rect width='5' height='5'/>").isComplete)
    XCTAssertFalse(try read("<rect width='5' height='5' filter='url(#f)'/>").isComplete)
    XCTAssertFalse(try read("<image href='https://example.com/a.png' width='5' height='5'/>").isComplete)
    XCTAssertFalse(try read("<foreignObject/>").isComplete)
  }

  func testAPageHasTheSizeItAsksFor() throws {
    XCTAssertEqual(try read("").size, CGSize(width: 100, height: 100))
    XCTAssertEqual(try read("", "viewBox='0 0 200 100' width='50'").size, CGSize(width: 50, height: 25))
    XCTAssertEqual(try read("", "").size, CGSize(width: 300, height: 150))
    XCTAssertEqual(try read("<title> A plan </title>").title, "A plan")
  }

  func testFilesThatCouldHarmOrAreNoDrawingAreRefused() {
    XCTAssertNil(NessieVectorDocument(Data("<html/>".utf8)))
    XCTAssertNil(NessieVectorDocument(Data()))
    XCTAssertNil(NessieVectorDocument(Data("<!DOCTYPE svg [<!ENTITY a 'b'>]><svg/>".utf8)))
    XCTAssertNotNil(NessieVectorDocument(Data("<svg viewBox='0 0 1 1'><rect width='1'".utf8)))
  }
}
