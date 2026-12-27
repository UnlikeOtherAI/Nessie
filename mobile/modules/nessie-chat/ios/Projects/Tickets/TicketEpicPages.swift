/// A refresh replaces the first page, even if its tickets were already on screen.
/// Only a continuation keeps earlier rows and deduplicates against them.
struct TicketEpicPages {
  private(set) var tickets: [ChatValue]?
  private(set) var next: String?

  mutating func accept(_ page: ChatValue, after cursor: String?) {
    let kept: [ChatValue] = cursor == nil ? [] : tickets ?? []
    var seen = Set(kept.map(\.id))
    tickets = kept + page["data"].items.filter { seen.insert($0.id).inserted }
    let meta = page["meta"]
    let continuation = meta["nextCursor"].text
    next = meta["hasMore"].yes && !continuation.isEmpty ? continuation : nil
  }
}
