import NessieUI
import SwiftUI

/// Every saved version of a page: what it said, who saved it, and a way to bring it back.
struct DocsVersionsSheet: View {
  let api: ChatAPI
  let page: DocsPage
  let writable: Bool
  let restored: () -> Void

  @State private var versions: [DocsVersion]?
  @State private var names = DocsNames()
  @State private var chosen: DocsVersion?
  /// The chosen version against the current one.
  @State private var changes: [DocsChange]?
  @State private var shared: DocsSharedFile?
  @State private var busy = false
  @State private var failure: String?

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let failure { NessieNotice(failure, tone: .warning).nessiePageMargin() }
      if let chosen {
        detail(chosen)
      } else if let versions {
        if versions.isEmpty { NessieEmptyState(docsText("versions.none"), icon: .document) }
        NessieSection {
          ForEach(versions, id: \.id) { version in
            NessieListRow(
              docsText("versions.number", ["number": String(version.number)]),
              subtitle: docsDetails(by(version), version.changeComment), accessory: .chevron
            ) { Task { await show(version) } }
          }
        }
      } else if failure == nil {
        NessieSkeleton(.list)
      }
    }
    .task { await load() }
    .sheet(item: $shared) { DocsShareSheet(url: $0.url) }
  }

  @ViewBuilder private func detail(_ version: DocsVersion) -> some View {
    NessieSection(docsText("versions.number", ["number": String(version.number)])) {
      NessieListRow(docsText("versions.title"), leading: .icon(.chevronLeft, tone: .neutral)) {
        chosen = nil
        changes = nil
      }
      NessieListRow(by(version), subtitle: version.changeComment)
    }
    VStack(spacing: NessieSpace.s8) {
      if page.kind == "file" {
        NessieButton(docsText("versions.download"), icon: .download, fullWidth: true, isLoading: busy) {
          Task { await download(version) }
        }
      }
      if writable, version.id != page.latestVersion?.id {
        NessieButton(docsText("versions.restore"), variant: .primary, fullWidth: true, isLoading: busy) {
          Task { await restore(version) }
        }
      }
    }
    .nessiePageMargin()
    if let changes { comparison(changes) }
  }

  private func comparison(_ changes: [DocsChange]) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieCardHeader(docsText("versions.compare"))
      if changes.allSatisfy({ $0.kind == .same }) { NessieNotice(docsText("versions.same"), tone: .info) }
      DocsComparison(changes: changes)
    }
    .nessiePageMargin()
  }

  private func by(_ version: DocsVersion) -> String {
    docsText(
      "versions.by",
      ["date": DevTime.dateTime(version.createdAt), "author": names.name(version.authorType, version.authorID)])
  }

  @MainActor private func load() async {
    do {
      names = await DocsNames.load(api)
      versions = try await DocsAPI.versions(api, pageID: page.id)
    } catch {
      failure = (error as? ChatFailure)?.message ?? docsText("error.documentLoad")
    }
  }

  @MainActor private func show(_ version: DocsVersion) async {
    chosen = version
    changes = nil
    guard page.kind == "document" else { return }
    let body = version.body
    let current = page.latestVersion?.body ?? ""
    let found = await Task.detached {
      DocsVersionDiff.changes(from: DocsContent.read(body), to: DocsContent.read(current))
    }.value
    guard chosen?.id == version.id else { return }
    changes = found
  }

  @MainActor private func download(_ version: DocsVersion) async {
    busy = true
    defer { busy = false }
    do {
      shared = DocsSharedFile(url: try await DocsAPI.download(api, page: page, version: version))
    } catch {
      failure = (error as? ChatFailure)?.message ?? docsText("error.fileLoad")
    }
  }

  @MainActor private func restore(_ version: DocsVersion) async {
    busy = true
    defer { busy = false }
    do {
      try await DocsAPI.restore(api, pageID: page.id, versionID: version.id)
      restored()
    } catch {
      failure = (error as? ChatFailure)?.message ?? docsText("error.actionFailed")
    }
  }
}

/// What changed on a page and who changed it, newest first, a page of the history at a time.
struct DocsActivitySheet: View {
  let api: ChatAPI
  let pageID: String

  @State private var entries: [ChatValue]?
  @State private var last: ChatValue = .null
  @State private var names = DocsNames()
  @State private var loading = false
  @State private var failed = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s0) {
      if let entries {
        if entries.isEmpty { NessieEmptyState(docsText("activity.empty"), icon: .document) }
        ForEach(Array(entries.enumerated()), id: \.element.id) { index, entry in
          NessieTimelineItem(
            names.actor(entry["actor"]) + " " + change(entry), meta: DevTime.dateTime(entry["at"].text),
            isLast: index == entries.count - 1 && last["next"].text.isEmpty
          )
        }
        if !last["next"].text.isEmpty {
          NessieButton(docsText("activity.showMore"), fullWidth: true, isLoading: loading) {
            Task { await load() }
          }
        }
        if !closing.isEmpty, !entries.isEmpty { Text(closing).nessieText(.footnote, .inkSubtle) }
      } else if !failed {
        NessieSkeleton(.list)
      }
      if failed {
        NessieErrorState(docsText("activity.loadError"), layout: .inline) { Task { await load() } }
      }
    }
    .nessiePageMargin()
    .task { await load() }
  }

  private func change(_ entry: ChatValue) -> String {
    let kind = entry["kind"].text
    switch kind {
    case "created": return docsText("activity.created", ["thing": docsText("activity.thing")])
    case "version_saved":
      return docsText("activity.version_saved", ["version": String(entry["versionNumber"].count)])
    default: return docsText("activity." + kind)
    }
  }

  /// The end of the list says whether older changes are withheld or no longer kept.
  private var closing: String {
    if last["end"].text == "unavailable" { return docsText("activity.stopped") }
    guard last["end"].text == "history" else { return "" }
    var line = docsText("activity.end")
    if last["retention"]["kind"].text == "since", let since = chatDate(last["retention"]["at"].text) {
      let days = Int((Date().timeIntervalSince(since) / 86_400).rounded())
      line += " " + docsText(
        "activity.retentionSince", ["days": String(days), "date": DevTime.dateTime(last["retention"]["at"].text)])
    }
    return line
  }

  @MainActor private func load() async {
    loading = true
    failed = false
    defer { loading = false }
    do {
      if entries == nil { names = await DocsNames.load(api) }
      let next = last["next"].text
      let found = try await DocsAPI.activity(api, pageID: pageID, before: next.isEmpty ? nil : next)
      entries = (entries ?? []) + found["entries"].items
      last = found
    } catch {
      failed = true
    }
  }
}
