import NessieUI
import SwiftUI

/// The discussion on a page: comments, and the notes made on passages, each with its replies. With `thread` it is
/// one note, opened from the words it was made on.
struct DocsCommentsSheet: View {
  let api: ChatAPI
  let page: DocsPage
  /// Whether this person may resolve a thread, as whoever may write the page does.
  let writable: Bool
  var thread: String?
  /// Called after something was written.
  var changed: () -> Void = {}

  @Environment(\.dismiss) private var dismiss
  @EnvironmentObject private var palette: ChatPalette
  /// The comment the emoji picker is choosing a reaction for.
  @State private var reacting: String?
  @State private var threads: [ChatValue]?
  @State private var names = DocsNames()
  /// The comments of an archived project are only read.
  @State private var archived = false
  @State private var draft = ""
  /// The thread being answered, or the comment being rewritten.
  @State private var replying: String?
  @State private var editing: String?
  @State private var deleting: String?
  @State private var busy = false
  @State private var failure: String?

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      if let failure { NessieNotice(failure, tone: .warning).nessiePageMargin() }
      if let threads {
        if threads.isEmpty { NessieEmptyState(docsText("comments.none"), icon: .message) }
        ForEach(threads, id: \.id) { thread in
          row(thread, root: thread)
          ForEach(thread["replies"].items, id: \.id) { reply in
            row(reply, root: thread).padding(.leading, NessieSpace.s32)
          }
          NessieDivider()
        }
        if !archived { composer }
      } else if failure == nil {
        NessieSkeleton(.list)
      }
    }
    .task { await load() }
    .sheet(isPresented: Binding(get: { reacting != nil }, set: { if !$0 { reacting = nil } })) {
      ChatEmojiSheet { glyph in
        if let id = reacting { Task { await react(id, glyph) } }
        reacting = nil
      }
      .environmentObject(palette).presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
    }
    .nessieConfirm(
      docsText("comments.deleteTitle"),
      isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
      message: docsText("comments.deleteBody"), confirmTitle: docsText("action.delete"),
      cancelTitle: docsText("action.cancel")
    ) {
      if let id = deleting { Task { await write { try await DocsAPI.deleteComment(api, id: id) } } }
    }
  }

  /// The thread the next words answer: the one that was chosen, or the only one there is.
  private var answered: String? { replying ?? thread }

  private var composer: some View {
    NessieComposer(
      text: $draft,
      placeholder: docsText(answered == nil ? "comments.add" : "comments.writeReply"),
      isBusy: busy,
      leading: replying == nil && editing == nil
        ? nil : NessieBarAction(.close, label: docsText("action.cancel")) { reset() },
      onSend: { Task { await send() } }
    )
    .nessiePageMargin()
  }

  private func row(_ item: ChatValue, root: ChatValue) -> some View {
    let kind = item["authorType"].text
    let author = names.name(kind, item["authorId"].text)
    let isRoot = item.id == root.id
    var notes: [String] = []
    if !item["editedAt"].text.isEmpty { notes.append(docsText("comments.edited")) }
    if isRoot, item["state"].text == "resolved" { notes.append(docsText("comments.resolved")) }
    return NessieMessageRow(
      author: author, time: DevTime.relative(item["createdAt"].text),
      avatar: NessieAvatar(name: author, size: .sm, shape: kind == "agent" ? .tile : .circle),
      tag: kind == "agent" ? docsText("comments.agent") : nil,
      note: notes.isEmpty ? nil : notes.joined(separator: " · "),
      reactions: reactions(item), menu: archived ? [] : [menu(item, root: root)],
      onReact: { reaction in
        if !archived { Task { await react(item.id, reaction.emoji) } }
      }
    ) {
      VStack(alignment: .leading, spacing: NessieSpace.s4) {
        if isRoot, !item["anchor"]["quote"].text.isEmpty {
          let gone = item["orphaned"].yes ? " " + docsText("comments.orphaned") : ""
          Text("“" + item["anchor"]["quote"].text + "”" + gone).nessieText(.caption, .inkMuted)
        }
        Text(item["body"].text).nessieText(.body, .ink)
      }
    }
  }

  private func reactions(_ item: ChatValue) -> [NessieReaction] {
    let all = item["reactions"].items
    var order: [String] = []
    for reaction in all where !order.contains(reaction["emoji"].text) { order.append(reaction["emoji"].text) }
    return order.map { emoji in
      let same = all.filter { $0["emoji"].text == emoji }
      return NessieReaction(emoji, count: same.count, isMine: same.contains { $0["userId"].text == api.userID })
    }
  }

  private func menu(_ item: ChatValue, root: ChatValue) -> [NessieMenuItem] {
    var items = [NessieMenuItem(docsText("comments.thumbsUp"), icon: .thumbsUp) {
      Task { await react(item.id, "👍") }
    }]
    items.append(NessieMenuItem(docsText("comments.addReaction"), icon: .smile) { reacting = item.id })
    items.append(NessieMenuItem(docsText("comments.reply"), icon: .reply) {
      reset()
      replying = root.id
    })
    if writable, item.id == root.id {
      let resolved = root["state"].text == "resolved"
      items.append(NessieMenuItem(docsText(resolved ? "comments.reopen" : "comments.resolve"), icon: .check) {
        Task { await write { try await DocsAPI.setResolved(api, id: root.id, resolved: !resolved) } }
      })
    }
    if item["authorType"].text == "user", item["authorId"].text == api.userID {
      items.append(NessieMenuItem(docsText("action.edit"), icon: .pencil) {
        reset()
        editing = item.id
        draft = item["body"].text
      })
      items.append(NessieMenuItem(docsText("action.delete"), icon: .trash, destructive: true) { deleting = item.id })
    }
    return items
  }

  private func reset() {
    draft = ""
    replying = nil
    editing = nil
  }

  @MainActor private func send() async {
    let body = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !body.isEmpty, !busy else { return }
    let sent = await write {
      if let editing {
        try await DocsAPI.editComment(api, id: editing, body: body)
      } else if let answered {
        try await DocsAPI.reply(api, to: answered, body: body)
      } else {
        try await DocsAPI.comment(api, pageID: page.id, body: body)
      }
    }
    if sent { reset() }
  }

  @MainActor private func react(_ id: String, _ emoji: String) async {
    await write { try await DocsAPI.react(api, id: id, emoji: emoji) }
  }

  /// Sends one change and reads the threads again, so what is shown is what the server holds.
  @discardableResult
  @MainActor private func write(_ change: () async throws -> Void) async -> Bool {
    busy = true
    defer { busy = false }
    do {
      try await change()
      failure = nil
    } catch {
      failure = (error as? ChatFailure)?.message ?? docsText("error.actionFailed")
      return false
    }
    changed()
    await load()
    return true
  }

  @MainActor private func load() async {
    do {
      if threads == nil {
        async let known = DocsNames.load(api)
        async let closed = DocsAPI.isArchived(api, page: page)
        (names, archived) = await (known, closed)
      }
      let all = try await DocsAPI.annotations(api, pageID: page.id)
      guard !Task.isCancelled, api.isActive else { return }
      let found = thread == nil ? all : all.filter { $0.id == thread }
      // The note that was opened is gone, so there is nothing left to show.
      if thread != nil, threads != nil, found.isEmpty { dismiss() }
      threads = found
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      failure = (error as? ChatFailure)?.message ?? docsText("error.documentLoad")
    }
  }
}
