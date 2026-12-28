import Foundation

/// An alert keeps its place. A thread moves each time it gets a new reply.
enum InboxPageOrder {
  case alert, latestReply

  private func key(_ item: ChatValue) -> String {
    self == .alert ? item.id : item["latestReply"].id
  }

  func olderRows(after first: [ChatValue], in rows: [ChatValue]) -> [ChatValue]? {
    guard let last = first.last else { return nil }
    let boundary = key(last)
    guard !boundary.isEmpty, let index = rows.firstIndex(where: { key($0) == boundary }),
      index + 1 < rows.count
    else { return nil }
    return Array(rows.dropFirst(index + 1))
  }
}
