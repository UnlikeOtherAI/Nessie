import NessieUI
import SwiftUI

/// How a folder's rows are ordered, as the web's finder offers it. Folders stay first whatever is chosen.
struct DocsSort: Equatable {
  enum Key: String, CaseIterable {
    case name, modified, created, size, kind

    var label: String { docsText("sort." + rawValue) }
  }

  var key = Key.name
  var descending = false

  /// The web's spelling of the choice, `name` or `name-desc`, which is also how it is kept.
  var stored: String { descending ? key.rawValue + "-desc" : key.rawValue }

  init(_ stored: String) {
    descending = stored.hasSuffix("-desc")
    key = Key(rawValue: stored.replacingOccurrences(of: "-desc", with: "")) ?? .name
  }

  func arrange(_ rows: [DocsPage]) -> [DocsPage] {
    rows.sorted { left, right in
      if (left.kind == "folder") != (right.kind == "folder") { return left.kind == "folder" }
      // A row with no size goes last in both directions.
      if key == .size, left.sizeBytes.isEmpty != right.sizeBytes.isEmpty { return right.sizeBytes.isEmpty }
      let order = compare(left, right)
      if order == .orderedSame { return left.id < right.id }
      return order == (descending ? .orderedDescending : .orderedAscending)
    }
  }

  private func compare(_ left: DocsPage, _ right: DocsPage) -> ComparisonResult {
    switch key {
    case .name:
      return left.title.localizedStandardCompare(right.title)
    case .modified:
      return left.updatedAt.compare(right.updatedAt)
    case .created:
      return left.value["createdAt"].text.compare(right.value["createdAt"].text)
    case .size:
      return left.sizeBytes.compare(right.sizeBytes, options: .numeric)
    case .kind:
      let kinds = family(left).compare(family(right))
      return kinds == .orderedSame ? left.title.localizedStandardCompare(right.title) : kinds
    }
  }

  private func family(_ page: DocsPage) -> String {
    page.kind == "file" ? "file." + DocsFileNames.ending(page.title) : page.kind
  }
}

/// The sheet that picks the order.
struct DocsSortSheet: ViewModifier {
  @Binding var isPresented: Bool
  @Binding var stored: String

  private var sort: DocsSort { DocsSort(stored) }

  func body(content: Content) -> some View {
    content.nessieSheet(docsText("sort.title"), isPresented: $isPresented, size: .medium) {
      NessieSection {
        ForEach(DocsSort.Key.allCases, id: \.self) { key in
          NessieChoiceRow(key.label, isSelected: sort.key == key) { change { $0.key = key } }
        }
      }
      NessieSection {
        NessieChoiceRow(docsText("sort.ascending"), isSelected: !sort.descending) { change { $0.descending = false } }
        NessieChoiceRow(docsText("sort.descending"), isSelected: sort.descending) { change { $0.descending = true } }
      }
    }
  }

  private func change(_ edit: (inout DocsSort) -> Void) {
    var next = sort
    edit(&next)
    stored = next.stored
  }
}
