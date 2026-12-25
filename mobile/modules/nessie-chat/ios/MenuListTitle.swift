import SwiftUI

/// How a list of names may read in a row too narrow for it, as the web's `GroupDmSidebarLabel` offers it
/// (`group-dm-sidebar-label.ts`): the whole list, the same with surnames initialised, then fewer names and "… +N".
/// A title that is not a list has the one reading it was given.
enum MenuListLabel {
  static func candidates(_ title: String) -> [String] {
    let names = title.split(separator: ",").map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
      .filter { !$0.isEmpty }
    guard names.count >= 2 else { return [title] }
    let short = names.map(abbreviated)
    var list = [names.joined(separator: ", "), short.joined(separator: ", ")]
    for shown in stride(from: short.count - 1, through: 1, by: -1) {
      list.append(short.prefix(shown).joined(separator: ", ") + " … +" + String(short.count - shown))
    }
    list.append("… +" + String(short.count))
    var seen = Set<String>()
    return list.filter { seen.insert($0).inserted }
  }

  /// "Anne Marie Smith" reads "Anne Marie S.".
  private static func abbreviated(_ name: String) -> String {
    let words = name.split(whereSeparator: \.isWhitespace).filter { !$0.isEmpty }
    guard words.count >= 2, let last = words.last else { return name }
    return words.dropLast().joined(separator: " ") + " " + String(last.prefix(1)) + "."
  }
}

/// A group conversation's title, a list of names: the first of its readings that fits the row, on one line, and
/// still named in full to assistive technology. Any other title, one with a comma too, is drawn as every title is.
struct MenuListTitle: View {
  let value: String
  let listsNames: Bool
  var emphasis = false
  var bold = false

  var body: some View {
    let readings = listsNames ? MenuListLabel.candidates(value) : [value]
    if readings.count == 1 {
      CatalogueTitle(value: value, emphasis: emphasis, bold: bold)
    } else {
      ViewThatFits(in: .horizontal) {
        ForEach(readings, id: \.self) { reading in
          Text(reading).fontWeight(bold ? .bold : emphasis ? .semibold : .regular).lineLimit(1)
        }
      }
      .accessibilityLabel(value)
    }
  }
}
