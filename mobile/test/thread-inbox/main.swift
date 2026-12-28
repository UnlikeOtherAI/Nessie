import Foundation

func row(_ root: String, _ latest: String? = nil) -> ChatValue {
  .object([
    "rootMessageId": .string(root), "unread": .flag(true),
    "latestReply": .object(["id": .string(latest ?? root + "-reply")]),
  ])
}

func page(_ items: [ChatValue], next: String? = nil, total: Int? = nil) -> ChatValue {
  .object([
    "items": .array(items), "unreadTotal": .number(Double(total ?? items.count)),
    "hasMore": .flag(next != nil), "nextCursor": next.map(ChatValue.string) ?? .null,
  ])
}

var list = ThreadInboxList(unreadOnly: true)

func receive(_ mode: ThreadInboxList.Mode, _ data: ChatValue) {
  guard let request = list.start(mode) else { fatalError("expected page") }
  list.receive(request, data: data)
  list.finish(request)
}

let first = row("one")
let second = row("two")
let third = row("three")
let fourth = row("four")
receive(.reload, page([first, second], next: "third", total: 5))
guard let more = list.start(.more) else { fatalError("missing second page") }
precondition(more.path.hasSuffix("?unread=true&cursor=third") && list.start(.live) == nil)
list.receive(more, data: page([third, fourth], next: "fifth", total: 5))
list.finish(more)
receive(.live, page([second, third], next: "fourth", total: 4))
precondition(list.items == [second, third, fourth] && list.cursor == "fifth")
let moved = row("four", "newest")
receive(.live, page([moved, second], next: "third", total: 4))
precondition(list.items == [moved, second, third] && list.cursor == "fifth")
// Same roots with new replies provide no overlap. The cursor must not skip any intervening cards.
let newer = row("two", "later")
receive(.live, page([moved, newer], next: "gap", total: 6))
precondition(list.items == [moved, newer] && list.cursor == "gap")
receive(.more, page([third, first], next: "fifth", total: 6))
receive(.live, page([]))
precondition(list.items.isEmpty && list.cursor == nil && list.unreadTotal == 0)

receive(.reload, page([first, second]))
let pending = list.mark(first)
let successful = list.mark(second)
guard let stale = list.start(.live) else { fatalError("missing refresh") }
list.confirm(successful)
list.receive(stale, data: page([first, second]))
list.finish(stale)
// The other write failed. Its row never disappeared and no snapshot can restore the read row.
precondition(list.items == [first] && list.unreadTotal == 1)
let all = list.mark()
let changed = row("one", "new reply")
receive(.reload, page([changed]))
list.confirm(pending)
list.confirm(all)
precondition(list.items == [changed] && list.unreadTotal == 1)

let oldVisit = list.mark(changed)
guard let oldPage = list.start(.live) else { fatalError("missing old page") }
list = ThreadInboxList(unreadOnly: false)
receive(.reload, page([changed, second]))
precondition(!list.owns(oldVisit))
let mark = list.mark(second)
list.confirm(mark)
precondition(list.items.count == 2 && !list.items[1]["unread"].yes && list.unreadTotal == 1)
list = ThreadInboxList(unreadOnly: true)
receive(.reload, page([changed], next: "rest", total: 3))
list.receive(oldPage, data: page([first]))
list.confirm(oldVisit)
precondition(list.items == [changed] && list.unreadTotal == 3 && list.cursor == "rest")
let bulk = list.mark()
list.confirm(bulk)
precondition(list.items.isEmpty && list.cursor == nil && list.unreadTotal == 0)
