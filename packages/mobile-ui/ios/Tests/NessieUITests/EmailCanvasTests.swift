@testable import NessieUI
import XCTest

final class EmailCanvasTests: XCTestCase {
  func testAnEmailIsDrawnSmallerToFitAndNeverLarger() {
    XCTAssertEqual(emailScale(available: 324, width: 648), 0.5)
    XCTAssertEqual(emailScale(available: 900, width: 648), 1)
    XCTAssertEqual(emailScale(available: 0, width: 648), 1)
  }

  func testAWideBlockMeetsItsNeighboursAndTheCard() {
    let spaces = emailRowSpaces(wide: [false, false, true, false], padding: 32, gap: 16)
    XCTAssertEqual(spaces, [
      EmailRowSpace(top: 32, bottom: 0, side: 32), EmailRowSpace(top: 16, bottom: 32, side: 32),
      EmailRowSpace(top: 0, bottom: 0, side: 0), EmailRowSpace(top: 32, bottom: 32, side: 32)
    ])
    XCTAssertEqual(emailRowSpaces(wide: [], padding: 32, gap: 16), [])
  }

  func testCellsShareWhatFixedOnesLeave() {
    XCTAssertEqual(
      emailCellWidths([(.fixed, 72), (.fill, 0), (.hug, 0)], ideal: [0, 0, 60], total: 300, gap: 0), [72, 168, 60])
    XCTAssertEqual(
      emailCellWidths([(.share, 0.25), (.share, 0.65)], ideal: [0, 0], total: 200, gap: 20), [50, 130])
    // Words longer than the room wrap in what is left.
    XCTAssertEqual(emailCellWidths([(.fixed, 48), (.hug, 0)], ideal: [0, 900], total: 200, gap: 0), [48, 152])
  }

  private let slots = [
    EmailSlotFrame(
      id: "root", refuses: [], inside: [], frame: CGRect(x: 0, y: 0, width: 300, height: 400),
      blocks: [CGRect(x: 0, y: 0, width: 300, height: 100), CGRect(x: 0, y: 100, width: 300, height: 200)]),
    EmailSlotFrame(
      id: "band:blocks", refuses: ["Section"], inside: ["band"], frame: CGRect(x: 20, y: 120, width: 260, height: 160),
      blocks: [CGRect(x: 20, y: 120, width: 260, height: 40)])
  ]

  func testABlockLandsInTheInnermostPlaceThatTakesIt() {
    let point = CGPoint(x: 100, y: 200)
    XCTAssertEqual(
      emailDropPlace(point, block: "a", type: "Text", slots: slots), NessieEmailPlace(slot: "band:blocks", index: 1))
    XCTAssertEqual(
      emailDropPlace(point, block: "b", type: "Section", slots: slots), NessieEmailPlace(slot: "root", index: 1))
    // Never into itself, and never nowhere: outside every place it is the email's own.
    XCTAssertEqual(
      emailDropPlace(point, block: "band", type: "Card", slots: slots), NessieEmailPlace(slot: "root", index: 1))
    XCTAssertEqual(
      emailDropPlace(CGPoint(x: 100, y: 900), block: "a", type: "Text", slots: slots),
      NessieEmailPlace(slot: "root", index: 2))
  }

  func testHearingItsOwnWordsBackLateKeepsWhatWasTypedSince() {
    let typing = EmailTyping(words: "").typed("H").typed("Ho").typed("How")
    XCTAssertEqual(typing.heard("H").words, "How")
    XCTAssertEqual(typing.heard("H").heard("How"), EmailTyping(words: "How"))
    XCTAssertEqual(typing.heard("Undone"), EmailTyping(words: "Undone"))
  }

  func testAPageIsReadFromJSON() throws {
    let page = try JSONDecoder().decode(NessieEmailPage.self, from: Data(Self.json.utf8))
    XCTAssertEqual(page.reach(.wide), 648)
    XCTAssertEqual(page.reach(.phone), 360)
    let band = try XCTUnwrap(page.blocks.first)
    XCTAssertTrue(band.isWide)
    XCTAssertEqual(band.slots.map(\.id), ["band:blocks"])
    XCTAssertTrue(band.holds("title"))
    XCTAssertFalse(band.holds("other"))
    XCTAssertEqual(band.slots.first?.blocks.first?.words, "Hello there")
    XCTAssertEqual(page.sources, ["sky"])
  }

  private static let words = """
    "align":"left","color":"#111827","face":"heading","letterSpacing":0,"lineHeight":1.2,"size":28,"weight":700,\
    "uppercase":false
    """
  private static let json = """
    {"background":"#f3f4f6","bodyFont":{"family":"Inter","category":"sans-serif"},"cardColor":"#ffffff",
    "cardPadding":32,"cardPaddingPhone":16,"cardRadius":8,"footerPaddingX":16,"gap":16,"marginX":12,"marginY":24,
    "headingFont":{"family":"Inter","category":"sans-serif"},"phoneWidth":360,"width":600,
    "footer":{\(words),"kind":"text","paragraphs":[]},
    "blocks":[{"id":"band","type":"Section","wide":true,"nodes":[{"kind":"box","align":"left","hug":false,"width":null,
    "frame":{"background":{"source":"sky","veil":"#000000","veilOpacity":0.4},
    "border":null,"fill":"#e4e9f0","minHeight":0,"padding":[24,32,24,32],"radius":0,
    "valign":"top","nodes":[{"kind":"slot","id":"band:blocks","refuses":["Section"],"blocks":[
    {"id":"title","type":"Heading","wide":false,"nodes":[{"kind":"text",\(words),
    "edit":{"field":"text","limit":300,"rich":false},
    "paragraphs":[{"before":0,"indent":0,"runs":[{"text":"Hello "},{"text":" there","weight":400}]}]}]}]}]}}]}]}
    """
}
