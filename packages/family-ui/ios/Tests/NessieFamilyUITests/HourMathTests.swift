import XCTest

@testable import NessieFamilyUI

/// The same cases as the web and Android (`tests/hours.json`).
final class HourMathTests: XCTestCase {
  private struct Case: Decodable {
    let name: String
    let now: Int?
    let spans: [[Value]]
    let places: [[Value]]
    let shown: [Int]
    /// How many ended before the hours shown, and the hours of the whole day where they differ.
    let earlier: Int?
    let whole: [Int]?
  }

  private enum Value: Decodable {
    case text(String), number(Int)

    init(from decoder: Decoder) throws {
      let container = try decoder.singleValueContainer()
      if let number = try? container.decode(Int.self) {
        self = .number(number)
      } else {
        self = .text(try container.decode(String.self))
      }
    }

    var text: String { if case .text(let text) = self { return text } else { return "" } }
    var number: Int { if case .number(let number) = self { return number } else { return 0 } }
  }

  func testEverySharedCase() throws {
    let file = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .appendingPathComponent("../../../tests/hours.json").standardizedFileURL
    let cases = try JSONDecoder().decode([Case].self, from: Data(contentsOf: file))
    XCTAssertFalse(cases.isEmpty)
    for item in cases {
      let spans = item.spans.map {
        FamHourMath.Span(key: $0[0].text, start: $0[1].number, end: $0[2].number)
      }
      let places = FamHourMath.place(spans)
      XCTAssertEqual(places.map(\.key), item.places.map { $0[0].text }, item.name)
      XCTAssertEqual(
        places.map { [$0.start, $0.end, $0.lane, $0.lanes] },
        item.places.map { $0.dropFirst().map(\.number) }, item.name)
      let shown = FamHourMath.shown(spans, now: item.now)
      XCTAssertEqual([shown.lowerBound, shown.upperBound], item.shown, item.name)
      XCTAssertEqual(places.count - FamHourMath.places(spans, in: shown).count, item.earlier ?? 0, item.name)
      let whole = FamHourMath.shown(spans, now: item.now, whole: true)
      XCTAssertEqual([whole.lowerBound, whole.upperBound], item.whole ?? item.shown, item.name)
    }
  }
}
