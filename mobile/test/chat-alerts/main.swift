import Foundation

func page(_ names: [String], next: String? = nil, read: Bool = false) -> ChatValue {
  .object([
    "data": .array(names.map { .object(["id": .string($0), "readAt": read ? .string("today") : .null]) }),
    "meta": .object(["hasMore": .flag(next != nil), "nextCursor": next.map(ChatValue.string) ?? .null]),
  ])
}

var list = ChatAlertList(unreadOnly: true)
let first = list.start(.reload)!
precondition(first.path.contains("unread=true"))
list.receive(first, page: page(["one", "two"], next: "third"), summary: nil)
precondition(!list.finish(first))
precondition(list.canMarkAll && list.unreadCount == 0)
let more = list.start(.more)!
precondition(more.path.hasSuffix("&cursor=third"))
list.fail(more)
precondition(!list.finish(more))
precondition(list.failedRead == .more && list.rows.map(\.id) == ["one", "two"])
let retry = list.start(list.failedRead!)!
precondition(retry.path == more.path)
precondition(list.start(.live) == nil)
list.receive(retry, page: page(["three"], next: "fourth"), summary: nil)
precondition(list.finish(retry))
list.markAllFailed = true
let partial = list.start(.live)!
list.receive(partial, page: page(["new", "one"], next: "second"), summary: nil)
precondition(!list.finish(partial))
precondition(list.markAllFailed && list.rows.map(\.id) == ["new", "one", "two", "three"])
precondition(list.nextCursor == "fourth")
let remoteRead = list.start(.live)!
list.receive(remoteRead, page: page(["new", "two"], next: "third"), summary: nil)
precondition(!list.finish(remoteRead))
precondition(list.rows.map(\.id) == ["new", "two", "three"] && list.nextCursor == "fourth")
let gap = list.start(.live)!
list.receive(gap, page: page(["newer", "fresh"], next: "between"), summary: nil)
precondition(!list.finish(gap))
precondition(list.rows.map(\.id) == ["newer", "fresh"] && list.nextCursor == "between")
let continuation = list.start(.more)!
precondition(continuation.path.hasSuffix("&cursor=between"))
list.receive(continuation, page: page(["middle", "new"], next: "second"), summary: nil)
precondition(!list.finish(continuation))
precondition(list.rows.map(\.id) == ["newer", "fresh", "middle", "new"])
let cleared = list.start(.live)!
list.receive(cleared, page: page([]), summary: nil)
precondition(!list.finish(cleared))
precondition(list.rows.isEmpty && list.nextCursor == nil && !list.canMarkAll && !list.markAllFailed)

let superseded = list.start(.reload)!
list = ChatAlertList(unreadOnly: false)
let current = list.start(.reload)!
list.receive(current, page: page(["read"], read: true), summary: nil)
precondition(!list.finish(current))
list.receive(superseded, page: page(["old"]), summary: .object(["unreadCount": .number(8)]))
precondition(list.rows.map(\.id) == ["read"] && !list.canMarkAll)

list = ChatAlertList(unreadOnly: true)
let unread = list.start(.reload)!
list.receive(unread, page: page(["one"], next: "more"), summary: nil)
precondition(!list.finish(unread))
list.markedAll(unreadCount: 0)
let refresh = list.start(.reload)!
list.fail(refresh)
precondition(!list.finish(refresh))
precondition(list.failedRead == .reload && !list.canMarkAll && list.nextCursor == nil)
