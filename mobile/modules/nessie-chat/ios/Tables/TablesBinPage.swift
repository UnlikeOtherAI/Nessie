import NessieUI
import SwiftUI

/// Recently deleted: every deleted table, who deleted it and when, until when it can be restored,
/// and Restore. Organisation owners and admins can also delete them all for good, which is asked
/// twice because nothing undoes it.
struct TablesBinPage: View {
  let client: TablesClient

  private struct Content: Hashable {
    let tables: [TableListItem]
    let canEmpty: Bool
  }

  @State private var phase: NessieLoadPhase<Content> = .loading
  @State private var revision = 0
  @State private var busy: String?
  @State private var problem: String?
  @State private var askingFirst = false
  @State private var askingSecond = false

  private var count: Int {
    if case .loaded(let content) = phase { return content.tables.count }
    return 0
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: {
      client.api.noteMutation()
      await load()
    }, content: {
      if let problem {
        NessieErrorState(problem, layout: .inline)
      }
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { content in list(content) })
    })
    .nessieTopBar(tablesText("bin.title"))
    .task(id: revision) { await load() }
    .nessieConfirm(
      tablesCount("bin.emptyFirst", count, ["count": String(count)]),
      isPresented: $askingFirst,
      confirmTitle: tablesText("bin.emptyContinue"),
      cancelTitle: tablesText("query.saveView.cancel")
    ) { askingSecond = true }
    .nessieConfirm(
      tablesText("bin.emptySecond"),
      isPresented: $askingSecond,
      confirmTitle: tablesText("bin.emptyConfirm"),
      cancelTitle: tablesText("query.saveView.cancel")
    ) { Task { await empty() } }
  }

  @ViewBuilder private func list(_ content: Content) -> some View {
    if content.tables.isEmpty {
      NessieEmptyState(tablesText("bin.nothing"), icon: .trash)
    } else {
      ForEach(content.tables) { table in row(table) }
      if content.canEmpty {
        NessieButton(
          tablesText("bin.emptyAll"), variant: .secondary, destructive: true, isLoading: busy == "empty"
        ) { askingFirst = true }
        .nessiePageMargin()
      }
    }
  }

  private func row(_ table: TableListItem) -> some View {
    // Deleted tables are kept for 30 days.
    let deleted = tableInstant(table.deletedAt ?? table.updatedAt)
    let day: (Date) -> String = { TableFormats.shared.day($0, locale: chatLocale(), year: true) }
    let line = tablesText("bin.deletedLine", [
      "name": tablesActorName(table.deletedByDisplay),
      "date": deleted.map(day) ?? "",
      "until": deleted.map { day($0.addingTimeInterval(30 * 86_400)) } ?? ""
    ])
    return VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieListRow(table.name, subtitle: line, subtitleLines: 3)
      NessieButton(tablesText("bin.restore"), variant: .secondary, isLoading: busy == table.id) {
        Task { await restore(table.id) }
      }
      .disabled(busy != nil)
      .nessiePageMargin()
    }
  }

  @MainActor private func load() async {
    if case .loaded = phase {} else if let kept = client.keptBin() {
      // Emptying waits for the live read, which says who may.
      phase = .loaded(Content(tables: kept.deletedTables, canEmpty: false))
    }
    do {
      async let admin = client.isOrganizationAdmin()
      async let bin = client.bin()
      let content = try await Content(tables: bin.deletedTables, canEmpty: admin)
      guard !Task.isCancelled, client.api.isActive else { return }
      phase = .loaded(content)
    } catch {
      guard !Task.isCancelled, client.api.isActive else { return }
      let sentence = tablesRefusalMessage(tablesRefusalRead(of: error))
      if case .loaded = phase, !readAccessLost(error) { problem = sentence } else { phase = .failed(sentence) }
    }
  }

  @MainActor private func restore(_ id: String) async {
    busy = id
    problem = nil
    defer { busy = nil }
    do {
      _ = try await client.restore(id)
      await load()
    } catch {
      problem = tablesRefusalMessage(tablesRefusalRead(of: error))
    }
  }

  @MainActor private func empty() async {
    busy = "empty"
    problem = nil
    defer { busy = nil }
    do {
      try await client.emptyBin()
      await load()
    } catch {
      problem = tablesRefusalMessage(tablesRefusalRead(of: error))
    }
  }
}
