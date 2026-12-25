import CoreGraphics
import Foundation

struct Colour: Equatable, CustomStringConvertible {
  let red: UInt8
  let green: UInt8
  let blue: UInt8
  let alpha: UInt8
  var description: String { "(\(red), \(green), \(blue), \(alpha))" }

  func isNear(_ other: Colour) -> Bool {
    zip([red, green, blue, alpha], [other.red, other.green, other.blue, other.alpha])
      .allSatisfy { abs(Int($0) - Int($1)) <= 2 }
  }
}

let dark = Colour(red: 0, green: 0, blue: 0, alpha: 255)
let light = Colour(red: 255, green: 255, blue: 255, alpha: 255)
let red = Colour(red: 178, green: 52, blue: 52, alpha: 255)
let green = Colour(red: 52, green: 178, blue: 52, alpha: 255)

var failures = 0

func fail(_ words: String) {
  print("FAIL \(words)")
  failures += 1
}

func document(_ body: String, box: String = "0 0 100 100") -> Data {
  Data(
    "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"\(box)\" width=\"128\" height=\"128\">\(body)</svg>".utf8)
}

/// The colour at a point of the page, from the top left, of a picture four pixels to the unit.
func colour(_ image: CGImage, _ x: Double, _ y: Double) -> Colour? {
  guard let bytes = image.dataProvider?.data.map({ $0 as Data }) else { return nil }
  let offset = Int(y * 4) * image.bytesPerRow + Int(x * 4) * 4
  guard offset >= 0, offset + 3 < bytes.count else { return nil }
  return Colour(red: bytes[offset], green: bytes[offset + 1], blue: bytes[offset + 2], alpha: bytes[offset + 3])
}

func expect(_ name: String, _ body: String, _ points: [(Double, Double, Colour)]) {
  let page = "<rect width=\"100\" height=\"100\" fill=\"#fff\"/>"
  guard let image = AvatarVector.image(document(page + body), side: 400) else {
    return fail("\(name): nothing drawn")
  }
  for (x, y, wanted) in points {
    let found = colour(image, x, y)
    if found?.isNear(wanted) != true {
      fail("\(name): \(found.map(\.description) ?? "nothing") at \(x), \(y), not \(wanted)")
    }
  }
}

func refuse(_ name: String, _ data: Data) {
  if AvatarVector.image(data, side: 64) != nil { fail("\(name): drawn, though it says more than the reader knows") }
}

expect(
  "a rectangle, counted from the top",
  "<rect x=\"20.00\" y=\"0.00\" width=\"20.00\" height=\"20.00\" fill=\"hsl(0, 55%, 45%)\"/>",
  [(30, 10, red), (10, 10, light), (30, 30, light), (30, 90, light)])
expect(
  "a ring is hollow",
  "<circle cx=\"50\" cy=\"40\" r=\"20\" fill=\"none\" stroke=\"hsl(480, 55%, 45%)\" stroke-width=\"10\"/>",
  [(50, 40, light), (50, 20, green), (70, 40, green), (50, 60, green), (50, 75, light)])
expect(
  "an arc that sweeps bulges up, one that does not bulges down",
  "<path d=\"M25.00 50.00 A 25.00 25.00 0 0 1 50.00 50.00 Z\" fill=\"#000000\"/>"
    + "<path d=\"M50.00 50.00 A 25.00 25.00 0 0 0 75.00 50.00 Z\" fill=\"#000000\"/>",
  [(37.5, 48, dark), (37.5, 52, light), (62.5, 48, light), (62.5, 52, dark)])
expect(
  "the long way round an arc", "<path d=\"M50 10 A 20 20 0 1 1 49.9 10 Z\"/>",
  [(50, 30, dark), (35, 30, dark), (65, 30, dark), (50, 5, light), (50, 55, light)])
expect(
  "an arc whose radii are too short grows them", "<path d=\"M20 50 A 5 5 0 0 1 80 50 Z\"/>",
  [(50, 25, dark), (50, 15, light), (50, 55, light)])
expect(
  "a turned ellipse", "<path d=\"M50 20 A 30 10 90 0 1 50 80 A 30 10 90 0 1 50 20 Z\"/>",
  [(50, 50, dark), (57, 50, dark), (43, 50, dark), (65, 50, light), (50, 15, light)])
expect(
  "curves and lines from the last point, without spaces",
  "<path d=\"m10,10h30v30l-30-.0z\"/>"
    + "<path d=\"M0 60C25 60,60 60,100 60L100 100L0 100Z\" fill=\"hsl(-240, 55%, 45%)\"/>",
  [(20, 20, dark), (45, 20, light), (20, 45, light), (50, 80, green), (50, 55, light)])
expect(
  "a curve with one handle, and one that goes on from it",
  "<path d=\"M0 50 Q 25 10 50 50 T 100 50 Z\"/>",
  [(25, 40, dark), (25, 25, light), (75, 60, dark), (75, 75, light)])

if let wide = AvatarVector.image(document("<rect width=\"200\" height=\"100\"/>", box: "0 0 200 100"), side: 144) {
  if wide.width != 144 || wide.height != 72 { fail("a wide page is \(wide.width) by \(wide.height)") }
} else {
  fail("a wide page: nothing drawn")
}

let square = "<rect width=\"10\" height=\"10\""
refuse("no document", Data())
refuse("a photo", Data([0xff, 0xd8, 0xff, 0xe0]))
refuse("a page without a size", Data("<svg xmlns=\"http://www.w3.org/2000/svg\">\(square)/></svg>".utf8))
refuse("an empty page", document("\(square)/>", box: "0 0 0 0"))
refuse("a cut document", Data(document("\(square)/>").dropLast(6)))
refuse("a picture inside", document("<image href=\"https://example.com/a.png\"/>"))
refuse("a script", document("<script>1</script>"))
refuse("words", document("<text x=\"1\" y=\"1\">AB</text>"))
refuse("a style of its own", document("\(square) style=\"fill:red\"/>"))
refuse("a turned group", document("<g transform=\"rotate(45)\">\(square)/></g>"))
refuse("a colour by name", document("\(square) fill=\"red\"/>"))
refuse("a colour from elsewhere", document("\(square) fill=\"url(#a)\"/>"))
refuse("a letter no path has", document("<path d=\"M0 0 B 10 10 20 0\"/>"))
refuse("a path that starts nowhere", document("<path d=\"L10 10\"/>"))
refuse("a path cut in the middle", document("<path d=\"M0 0 L10\"/>"))

guard CommandLine.arguments.count == 2,
  let text = try? String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8)
else { fatalError("pass the path of generated.tsv") }
let generated = text.split(separator: "\n").map { $0.split(separator: "\t", maxSplits: 1).map(String.init) }
if generated.count != 5 { fail("generated.tsv has \(generated.count) avatars") }
for row in generated where row.count == 2 {
  guard let image = AvatarVector.image(Data(row[1].utf8), side: 400) else {
    fail("generated \(row[0]): nothing drawn")
    continue
  }
  var colours: [Colour] = []
  for x in stride(from: 2.0, to: 100, by: 4) {
    for y in stride(from: 2.0, to: 100, by: 4) {
      guard let found = colour(image, x, y) else { continue }
      if found.alpha != 255 { fail("generated \(row[0]): the page shows through at \(x), \(y)") }
      if !colours.contains(where: { $0.isNear(found) }) { colours.append(found) }
    }
  }
  if colours.count < 2 { fail("generated \(row[0]): one flat colour") }
}
print(failures == 0 ? "avatar-vector: every picture is right" : "avatar-vector: \(failures) failure(s)")
exit(failures == 0 ? 0 : 1)
