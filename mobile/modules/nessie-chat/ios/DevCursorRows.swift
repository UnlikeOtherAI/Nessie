import NessieUI
import SwiftUI

/// Follows the cursor from each current page. If a live page moves the boundary,
/// the continuation reloads from the new cursor at the same expanded depth.
struct DevCursorRows<Row: View>: View {
  let api: ChatAPI
  let data: ChatValue
  let rowsKey: String
  let revision: Int
  let path: (String) -> String
  var unpack: (ChatValue) -> ChatValue = { $0 }
  var sort: ([ChatValue]) -> [ChatValue] = { $0 }
  let identity: (ChatValue) -> String
  @ViewBuilder let row: (ChatValue) -> Row
  @State private var depth = 0

  var body: some View {
    page(data, position: 0, seen: [], cursors: [])
  }

  private struct Item: Identifiable {
    let id: String
    let value: ChatValue
  }

  private func page(_ data: ChatValue, position: Int, seen: Set<String>, cursors: Set<String>) -> AnyView {
    var unique = seen
    let rows = sort(data[rowsKey].items).filter { unique.insert(identity($0)).inserted }
    let items = rows.map { Item(id: identity($0), value: $0) }
    let cursor = data["nextCursor"].text
    let canContinue = !cursor.isEmpty && !cursors.contains(cursor)
    let nextSeen = unique
    return AnyView(Group {
      ForEach(items) { row($0.value) }
      if canContinue {
        if position < depth {
          DevRead(api: api, path: path(cursor), loadingKey: "work.loading", errorKey: "work.loadError",
                  revision: revision) { answer in
            page(unpack(answer), position: position + 1, seen: nextSeen, cursors: cursors.union([cursor]))
          }
          .id(cursor)
        } else {
          NessieLoadMore(.more, title: devText("executors.catalog.more")) { depth += 1 }
        }
      }
    })
  }
}
