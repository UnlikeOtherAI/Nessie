@testable import NessieUI
import XCTest

/// Every letter is 10 wide and every line 20 tall, so the sums can be done by hand.
private struct SquareRuler: DrawnRuler {
  func words(_ box: DrawnBox, width: CGFloat?) -> (size: CGSize, baseline: CGFloat) {
    let text = (box.runs ?? []).map(\.text).joined()
    let whole = CGFloat(text.count) * 10
    guard box.single != true, let width, whole > width else { return (CGSize(width: whole, height: 20), 15) }
    var lines = 1
    var used: CGFloat = 0
    for word in text.split(separator: " ") {
      let own = CGFloat(word.count) * 10
      if used > 0, used + 10 + own > width {
        lines += 1
        used = own
      } else {
        used += used > 0 ? own + 10 : own
      }
    }
    return (CGSize(width: width, height: CGFloat(lines) * 20), 15)
  }

  func longestWord(_ box: DrawnBox) -> CGFloat {
    let text = (box.runs ?? []).map(\.text).joined()
    return CGFloat(text.split(separator: " ").map(\.count).max() ?? 0) * 10
  }

  func picture(_ key: String) -> CGSize? { key == "wide" ? CGSize(width: 200, height: 100) : nil }
}

final class DrawnLayoutTests: XCTestCase {
  private func scene(_ json: String, width: CGFloat = 300) throws -> DrawnScene {
    let document = try XCTUnwrap(NessieDrawnDocument(json: json))
    return DrawnScene(document.page, width: width, ruler: SquareRuler())
  }

  private func words(_ text: String, _ more: String = "") -> String {
    "{\"runs\":[{\"text\":\"\(text)\",\"size\":16,\"color\":\"#000000\"}]\(more)}"
  }

  private func frames(_ json: String, width: CGFloat = 300) throws -> [CGRect] {
    try scene("{\"root\":\(json)}", width: width).root.children.map(\.frame)
  }

  func testBlocksStandUnderEachOtherAndTheirMarginsMeet() throws {
    let frames = try frames("""
      {"layout":"block","padding":[10,10,10,10],"children":[
        \(words("one", ",\"margin\":[0,0,12,0]")),\(words("two", ",\"margin\":[20,0,0,0]")),
        {"width":100,"height":30,"margin":[0,null,0,null]}]}
      """)
    XCTAssertEqual(frames[0], CGRect(x: 10, y: 10, width: 280, height: 20))
    XCTAssertEqual(frames[1].minY, 50)
    XCTAssertEqual(frames[2], CGRect(x: 100, y: 70, width: 100, height: 30))
  }

  func testARowSharesOutWhatIsLeft() throws {
    let frames = try frames("""
      {"layout":"row","gaps":[0,10],"children":[
        {"width":50,"height":40,"shrink":0},{"layout":"block","grow":1,"basis":0,"children":[\(words("a"))]},
        {"layout":"block","grow":3,"basis":0,"children":[]}]}
      """)
    XCTAssertEqual(frames.map(\.width), [50, 57.5, 172.5])
    XCTAssertEqual(frames.map(\.minX), [0, 60, 127.5])
    // The shorter ones are as tall as the tallest.
    XCTAssertEqual(frames.map(\.height), [40, 40, 40])
  }

  func testARowNeverShrinksWordsBelowTheirLongest() throws {
    let frames = try frames("""
      {"layout":"row","children":[\(words("aaaaaaaaaa bb")),{"width":250,"height":10}]}
      """, width: 200)
    XCTAssertEqual(frames[0].width, 100, accuracy: 0.1)
    XCTAssertEqual(frames[1].width, 100, accuracy: 0.1)
    XCTAssertEqual(frames[0].height, 40)
  }

  func testAColumnShrinksABoxToWhatIsInIt() throws {
    let frames = try frames("""
      {"layout":"column","height":100,"children":[{"width":50,"height":200},\(words("foot"))]}
      """)
    XCTAssertEqual(frames.map(\.height), [80, 20])
  }

  func testARowWrapsJustifiesAndSpringsApart() throws {
    let wrapped = try frames("""
      {"layout":"row","wrap":true,"gaps":[5,10],"children":[
        {"width":140,"height":20},{"width":140,"height":30},{"width":140,"height":20}]}
      """)
    XCTAssertEqual(wrapped[2].origin, CGPoint(x: 0, y: 35))
    let between = try frames("""
      {"layout":"row","justify":"between","align":"center","children":[
        {"width":50,"height":20},{"width":50,"height":40}]}
      """)
    XCTAssertEqual(between[0].origin, CGPoint(x: 0, y: 10))
    XCTAssertEqual(between[1].minX, 250)
    let sprung = try frames("""
      {"layout":"row","children":[{"width":50,"height":20},{"width":50,"height":20,"margin":[0,0,0,null]}]}
      """)
    XCTAssertEqual(sprung[1].minX, 250)
  }

  func testAColumnFillsTheHeightItMustHave() throws {
    let frames = try frames("""
      {"layout":"column","minHeight":200,"children":[
        {"height":20},{"layout":"row","grow":1,"basis":{"part":0},"children":[]},\(words("foot"))]}
      """)
    XCTAssertEqual(frames.map(\.height), [20, 160, 20])
    XCTAssertEqual(frames[2].minY, 180)
  }

  func testGridsDivideFitAndSpan() throws {
    let spanned = try frames("""
      {"layout":"grid","gaps":[10,10],"tracks":[{"share":1},{"share":1},{"size":80}],"children":[
        {"height":20,"span":2},{"height":30},{"height":10,"column":2}]}
      """)
    XCTAssertEqual(spanned[0], CGRect(x: 0, y: 0, width: 210, height: 20))
    XCTAssertEqual(spanned[1], CGRect(x: 220, y: 0, width: 80, height: 30))
    XCTAssertEqual(spanned[2].origin, CGPoint(x: 110, y: 40))
    let fitted = try frames("""
      {"layout":"grid","gaps":[0,0],"columns":{"least":90},"children":[{"height":1},{"height":1},{"height":1},
        {"height":1}]}
      """)
    XCTAssertEqual(fitted.map(\.minX), [0, 100, 200, 0])
  }

  func testAGridSharesOutTheLeastHeightItMustHave() throws {
    let frames = try frames("""
      {"layout":"grid","minHeight":100,"tracks":[{"share":1}],"children":[{"height":20},{"height":20}]}
      """)
    XCTAssertEqual(frames.map(\.minY), [0, 50])
  }

  func testNothingThatCanGiveWayMakesAGridWiderThanItsRoom() throws {
    let yielding = [
      "{\"layout\":\"block\",\"children\":[{\"picture\":{\"key\":\"wide\"},\"maxWidth\":{\"part\":1}}]}",
      "{\"layout\":\"block\",\"clips\":true,\"children\":[{\"width\":300,\"height\":10}]}",
      "{\"layout\":\"block\",\"minWidth\":0,\"children\":[{\"width\":300,\"height\":10}]}",
    ]
    for box in yielding {
      let frames = try frames("""
        {"layout":"grid","tracks":[{"share":1},{"share":1}],"children":[\(box),\(words("a"))]}
        """, width: 200)
      XCTAssertEqual(frames.map(\.width), [100, 100], box)
    }
    let firm = try frames("""
      {"layout":"grid","tracks":[{"share":1},{"share":1}],"children":[
        {"layout":"block","children":[{"width":150,"height":10}]},\(words("a"))]}
      """, width: 200)
    XCTAssertEqual(firm.map(\.width), [150, 50])
  }

  func testATableGivesRoomToTheColumnsThatNeedIt() throws {
    let frames = try frames("""
      {"layout":"grid","table":true,"tracks":[{"auto":true},{"auto":true}],"children":[
        \(words("ab")),\(words("aaaa bbbb cccc dddd eeee ffff gggg"))]}
      """, width: 200)
    XCTAssertEqual(frames[0].width + frames[1].width, 200, accuracy: 0.1)
    XCTAssertEqual(frames[0].width, 20, accuracy: 0.1)
    XCTAssertGreaterThan(frames[1].height, 20)
  }

  func testMixedLinesWrapAndShareABaseline() throws {
    let frames = try frames("""
      {"layout":"line","children":[\(words("aaaaa")),{"width":40,"height":30,"stand":"center"},\(words("bbbbbb"))]}
      """, width: 100)
    XCTAssertEqual(frames[0].minY, 5)
    XCTAssertEqual(frames[1].minX, 50)
    XCTAssertEqual(frames[2].origin, CGPoint(x: 0, y: 30))
  }

  func testBoxesOutOfTheFlowGoByTheOneThatHoldsThem() throws {
    let scene = try scene("""
      {"root":{"layout":"block","padding":[20,20,20,20],"children":[
        {"layout":"block","holds":true,"height":100,"children":[
          {"width":10,"height":10,"place":[null,5,5,null]},{"place":[0,0,0,0],"depth":-1},
          {"width":40,"height":10,"place":[{"part":0.5},null,null,{"part":0.5}],"shift":[{"part":-0.5},0]}]}]}}
      """)
    let places = scene.root.children[0].children
    XCTAssertEqual(places[0].frame, CGRect(x: 20, y: 20, width: 260, height: 100))
    XCTAssertEqual(places[1].frame, CGRect(x: 265, y: 105, width: 10, height: 10))
    XCTAssertEqual(places[2].frame.origin, CGPoint(x: 130, y: 70))
  }

  func testPicturesKeepTheirShape() throws {
    let frames = try frames("""
      {"layout":"block","children":[{"picture":{"key":"wide"},"maxWidth":{"part":1}},
        {"picture":{"key":"none","width":60,"height":40}}]}
      """, width: 100)
    XCTAssertEqual(frames[0].size, CGSize(width: 100, height: 50))
    XCTAssertEqual(frames[1].size, CGSize(width: 60, height: 40))
  }

  func testLayersOpenBesideTheirBoxAndTakeTheTap() throws {
    let page = """
      {"width":200,"window":200,"root":{"layout":"block","children":[
        {"id":"menu","width":50,"height":20,"action":"open"},{"height":300,"action":"below"}]},
       "layers":[{"box":{"width":80,"height":60,"action":"pick"},"beside":"menu","side":"bottom"}]}
      """
    let scene = try scene(page)
    XCTAssertEqual(scene.layers[0].frame, CGRect(x: 8, y: 28, width: 80, height: 60))
    XCTAssertEqual(scene.action(at: CGPoint(x: 20, y: 40), slack: 0) { _, _ in nil }, "pick")
    XCTAssertEqual(scene.action(at: CGPoint(x: 20, y: 10), slack: 0) { _, _ in nil }, "open")
    XCTAssertEqual(scene.action(at: CGPoint(x: 150, y: 150), slack: 0) { _, _ in nil }, "below")
  }

  func testABoxCoversWhatLiesUnderIt() throws {
    let page = """
      {"width":200,"window":200,"root":{"layout":"block"},"layers":[{"box":{
        "place":[0,0,0,0],"layout":"column","align":"center","justify":"center","children":[
          {"place":[0,0,0,0],"action":"close"},
          {"width":100,"height":100,"holds":true,"layout":"block","children":[{"width":20,"height":20,"action":"yes"}]}
        ]}}]}
      """
    let scene = try scene(page)
    XCTAssertEqual(scene.action(at: CGPoint(x: 5, y: 5), slack: 0) { _, _ in nil }, "close")
    XCTAssertEqual(scene.action(at: CGPoint(x: 60, y: 60), slack: 0) { _, _ in nil }, "yes")
    XCTAssertNil(scene.action(at: CGPoint(x: 120, y: 120), slack: 0) { _, _ in nil })
  }

  func testANearMissStillCounts() throws {
    let scene = try scene("""
      {"root":{"layout":"block","padding":[20,20,20,20],"children":[{"width":20,"height":20,"action":"small"}]}}
      """)
    XCTAssertEqual(scene.action(at: CGPoint(x: 45, y: 30), slack: 8) { _, _ in nil }, "small")
    XCTAssertNil(scene.action(at: CGPoint(x: 60, y: 30), slack: 8) { _, _ in nil })
  }

  func testAScreenReaderGetsHeadingsWordsAndButtonsInOrder() throws {
    let scene = try scene("""
      {"root":{"layout":"block","children":[{"layout":"block","role":"heading","level":2,"children":[\(words("Plan"))]},
        {"layout":"row","action":"go","role":"button","children":[\(words("Go on"))]},
        {"silent":true,"layout":"block","children":[\(words("x"))]},\(words("Then this"))]}}
      """)
    let spots = DrawnSpot.read(scene)
    XCTAssertEqual(spots.map(\.label), ["Plan", "Go on", "Then this"])
    XCTAssertEqual(spots[0].level, 2)
    XCTAssertEqual(spots[1].action, "go")
  }

  func testOtherPagesAreRefused() {
    XCTAssertNil(NessieDrawnDocument(json: "[]"))
    XCTAssertNil(NessieDrawnDocument(json: "{\"width\":10}"))
  }

  func testRealLettersWrapAndEndInAnEllipsis() {
    var box = DrawnBox()
    box.runs = [DrawnRun(text: "Words that need more than one line", size: 16, color: "#000000")]
    box.line = 20
    XCTAssertGreaterThan(DrawnLines(box, width: 100).size.height, 40)
    box.single = true
    box.cut = true
    let cut = DrawnLines(box, width: 100)
    XCTAssertEqual(cut.size.height, 20)
    XCTAssertLessThanOrEqual(cut.size.width, 101)
    box.runs = [DrawnRun(text: "one\n\ntwo", size: 16, color: "#000000")]
    XCTAssertEqual(DrawnLines(box, width: nil).lines.count, 3)
  }
}
