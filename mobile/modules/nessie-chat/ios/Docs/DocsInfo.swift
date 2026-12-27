import NessieUI
import SwiftUI

/// What Get Info is about: a page, or the top of a space.
enum DocsSubject {
  case page(DocsPage)
  case space(id: String, name: String)

  var id: String {
    switch self {
    case .page(let page): return page.id
    case .space(let id, _): return id
    }
  }

  var title: String {
    switch self {
    case .page(let page): return page.title
    case .space(_, let name): return name
    }
  }

  var isSharedByLink: Bool {
    if case .page(let page) = self { return page.value["sharedByLink"].yes }
    return false
  }

  func info(_ api: ChatAPI) async throws -> ChatValue {
    switch self {
    case .page(let page): return try await DocsAPI.info(api, pageID: page.id)
    case .space(let id, _): return try await DocsAPI.info(api, spaceID: id)
    }
  }
}

/// What a page is: its size, what it holds, where it is, when it was made and who can see it.
struct DocsInfoSheet: View {
  let api: ChatAPI
  let subject: DocsSubject
  /// Called once a page is being indexed again, so the list behind stops saying it failed.
  var reindexed: () -> Void = {}

  @State private var info: ChatValue?
  @State private var names = DocsNames()
  @State private var failure: String?
  @State private var retrying = false

  var body: some View {
    VStack(spacing: NessieSpace.s12) {
      if let failure { NessieNotice(failure, tone: .warning).nessiePageMargin() }
      if let info {
        NessieSection(subject.title) {
          ForEach(rows(info), id: \.label) { row in NessieValueRow(row.label, value: row.value) }
        }
        if case .page(let page) = subject, info["canRetryIndexing"].yes, info["ownIndexing"]["state"].text == "failed" {
          NessieButton(docsText("indexing.retry"), icon: .refresh, isLoading: retrying) {
            Task { await retry(page.id) }
          }
          .nessiePageMargin()
        }
      }
    }
    .task(id: subject.id) { await load() }
  }

  @MainActor private func retry(_ pageID: String) async {
    guard !retrying else { return }
    retrying = true
    defer { retrying = false }
    do {
      try await DocsAPI.reindex(api, pageID: pageID)
      reindexed()
      await load()
    } catch {
      guard api.isActive else { return }
      failure = (error as? ChatFailure)?.message ?? docsText("indexing.couldNotStart")
    }
  }

  @MainActor private func load() async {
    do {
      let found = try await subject.info(api)
      names = await DocsNames.load(api)
      info = found
      failure = nil
    } catch {
      guard api.isActive else { return }
      failure = (error as? ChatFailure)?.message ?? docsText("info.loadFailed")
    }
  }

  private func rows(_ info: ChatValue) -> [(label: String, value: String)] {
    let folder = isFolder(info)
    var rows = [(docsText("info.kind"), kind(info["kind"].text))]
    rows.append((docsText("info.size"), bytes(info["sizeBytes"].text)))
    if info["storageBytes"].text != info["sizeBytes"].text {
      let kept = info["retainedVersions"].count
      let earlier = kept > 0 ? docsCount("info.earlier", kept) : ""
      rows.append((docsText("info.onDisk"), [bytes(info["storageBytes"].text), earlier]
        .filter { !$0.isEmpty }.joined(separator: " ")))
    }
    if folder { rows.append((docsText("info.contains"), contents(info))) }
    let home = info["home"]
    let trail = [home["spaceName"].text] + home["parentPath"].items.map { $0["title"].text }
    rows.append((docsText("info.where"), trail.joined(separator: " › ")))
    let author = names.name("user", info["createdBy"].text)
    rows.append((docsText("info.created"), day(info["createdAt"].text) + " " + docsText("info.by") + " " + author))
    rows.append((docsText("info.modified"), day(info["updatedAt"].text)))
    if let line = search(info) { rows.append((docsText("info.search"), line)) }
    rows.append((docsText("info.sharing"), sharing(info)))
    return rows.map { (label: $0.0, value: $0.1) }
  }

  /// The top of a space holds things as a folder does.
  private func isFolder(_ info: ChatValue) -> Bool { ["folder", "space"].contains(info["kind"].text) }

  private func kind(_ kind: String) -> String {
    switch kind {
    case "folder", "space": return docsText("info.kindFolder")
    case "document": return docsText("info.kindDocument")
    case "spreadsheet": return docsText("info.kindSpreadsheet")
    case "package": return docsText("info.kindWireframe")
    default:
      let ending = DocsFileNames.ending(subject.title).uppercased()
      let file = docsText("info.kindFile")
      return ending.isEmpty ? file : file + " (" + ending + ")"
    }
  }

  private func contents(_ info: ChatValue) -> String {
    let counts = info["counts"]
    let parts = ["folders", "documents", "spreadsheets", "files"].compactMap { name -> String? in
      let count = counts[name].count
      return count > 0 ? docsCount("info." + name, count) : nil
    }
    let body = parts.isEmpty ? docsText("info.nothing") : parts.joined(separator: ", ")
    return info["truncated"].yes ? body + " (" + docsText("info.countedUpTo") + ")" : body
  }

  private func search(_ info: ChatValue) -> String? {
    guard isFolder(info) else { return DocsBadges.searchSentence(info["ownIndexing"]) }
    let indexing = info["indexing"]
    let (indexed, pending, left) = (indexing["indexed"].count, indexing["pending"].count, indexing["notIndexed"].count)
    guard indexed + pending + left > 0 else { return nil }
    return docsText(
      "info.searchCounts", ["indexed": String(indexed), "pending": String(pending), "notIndexed": String(left)])
  }

  private func sharing(_ info: ChatValue) -> String {
    let access = info["access"]
    var line: String
    if access["mode"].text == "personal" {
      let count = access["shareCount"].count
      line = count > 0 ? docsCount("access.people", count) : docsText("share.onlyYou")
    } else {
      line = DocsReadout(access: access, projectName: info["home"]["projectName"].text, names: names).headline
    }
    if subject.isSharedByLink { line += " · " + docsText("badge.sharedByLink") }
    return line
  }

  private func bytes(_ text: String) -> String {
    ByteCountFormatter.string(fromByteCount: Int64(text) ?? 0, countStyle: .file)
  }

  private func day(_ text: String) -> String {
    guard let date = chatDate(text) else { return text }
    return date.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened).locale(chatLocale()))
  }
}
