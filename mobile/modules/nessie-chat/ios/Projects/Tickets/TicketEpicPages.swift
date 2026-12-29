/// A refresh replaces the first page, even if its tickets were already on screen.
/// Only a continuation keeps earlier rows and deduplicates against them.
struct TicketEpicPages {
  private(set) var tickets: [ChatValue]?
  private(set) var next: String?
  private(set) var loadedPages = 0

  /// Swap two visible siblings without assuming the last loaded page ends the epic.
  func move(_ id: String, by offset: Int) -> (taskID: String, beforeID: String)? {
    guard let tickets, offset == -1 || offset == 1,
          let index = tickets.firstIndex(where: { $0.id == id }),
          tickets.indices.contains(index + offset) else { return nil }
    let neighbor = tickets[index + offset].id
    return offset == 1 ? (neighbor, id) : (id, neighbor)
  }

  mutating func accept(_ page: ChatValue, after cursor: String?) {
    loadedPages = cursor == nil ? 1 : loadedPages + 1
    let kept: [ChatValue] = cursor == nil ? [] : tickets ?? []
    var seen = Set(kept.map(\.id))
    tickets = kept + page["data"].items.filter { seen.insert($0.id).inserted }
    let meta = page["meta"]
    let continuation = meta["nextCursor"].text
    next = meta["hasMore"].yes && !continuation.isEmpty ? continuation : nil
  }
}
