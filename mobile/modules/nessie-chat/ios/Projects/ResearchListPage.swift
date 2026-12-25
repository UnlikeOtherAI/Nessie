import NessieUI
import SwiftUI

private let researchRunsPath = "/api/v1/integrations/products/deep-water/research-runs"

/// `/knowledge-base/views/deep-water-research` — every research this person may see, newest first. A brief
/// opens over the list (`?research=<runId>`); the server decides what is listed and nothing filters it again.
struct ResearchListPage: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let initialRunID: String?
  let navigate: (String) -> Void
  let signOut: () -> Void

  private struct Opened: Identifiable { let id: String }

  @State private var runs: [ChatValue] = []
  @State private var cursor: String?
  @State private var phase = NessieLoadPhase<Bool>.loading
  @State private var more = NessiePagingState.more
  @State private var canStart = false
  @State private var starting = false
  @State private var opened: Opened?
  @State private var revision = 0

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await load() }) {
      if canStart {
        NessieButton(L("New research"), variant: .primary, fullWidth: true) { starting = true }
          .nessiePageMargin()
      }
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { _ in
        if runs.isEmpty && cursor == nil {
          NessieEmptyState(L("No research yet"), icon: .search)
          Text(L("""
            Research you start here or from a conversation — and research an agent starts for you — \
            appears here.
            """))
            .nessieText(.footnote, .inkMuted)
            .nessiePageMargin()
        } else {
          NessieSection {
            ForEach(runs, id: \.id) { run in row(run) }
          }
          if cursor != nil {
            NessieLoadMore(more, title: L("Load more")) { Task { await loadMore() } }
          }
        }
      })
    }
    .navigationTitle(L("Research"))
    .task(id: revision) { await load() }
    .onAppear { if let initialRunID, UUID(uuidString: initialRunID) != nil { opened = Opened(id: initialRunID) } }
    .sheet(item: $opened, onDismiss: { revision += 1 }) { run in
      ChatResearchBriefView(
        api: api, runID: run.id,
        navigate: { target in
          opened = nil
          navigate(target)
        },
        close: { opened = nil }, signOut: signOut
      )
      .environmentObject(palette)
    }
    .sheet(isPresented: $starting, onDismiss: { revision += 1 }, content: {
      ChatResearchNewSheet(
        api: api,
        navigate: { target in
          starting = false
          navigate(target)
        },
        close: { starting = false }, signOut: signOut
      )
      .environmentObject(palette)
    })
  }

  private func row(_ run: ChatValue) -> some View {
    let title = run["title"].text.trimmingCharacters(in: .whitespacesAndNewlines)
    let byAgent = run["origin"]["kind"].text == "agent" ? L("Started by an agent") : ""
    let date = chatDate(run["createdAt"].text)?.formatted(date: .abbreviated, time: .omitted) ?? ""
    let status = status(run["status"].text)
    return NessieListRow(
      title.isEmpty ? run["topic"].text : title,
      subtitle: projectsDetails(date, byAgent),
      accessory: status.map { .pill($0.label, tone: $0.tone) } ?? .chevron
    ) { opened = Opened(id: run.id) }
  }

  private func status(_ value: String) -> (label: String, tone: NessieTone)? {
    switch value {
    case "drafting": return (L("Agreeing the brief"), .accent)
    case "starting": return (L("Starting"), .info)
    case "running": return (L("Researching"), .info)
    case "completed": return (L("Finished"), .success)
    case "failed": return (L("Didn’t finish"), .danger)
    case "cancelled": return (L("Cancelled"), .neutral)
    default: return nil
    }
  }

  private func load() async {
    if runs.isEmpty { phase = .loading }
    do {
      let page = try await api.page(researchRunsPath, "GET", nil, forceNetwork: true)
      let products = try await api.get("/api/v1/integrations/products", forceNetwork: true)
      guard !Task.isCancelled, api.isActive else { return }
      runs = page["data"]["items"].items
      let next = page["meta"]["nextCursor"].text
      cursor = next.isEmpty ? nil : next
      canStart = products.items.first { $0["slug"].text == "deep-water" }?["research"]["state"].text == "ready"
      more = .more
      phase = .loaded(true)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if chatAccessLost(error) { runs = [] }
      guard runs.isEmpty else { return }
      phase = .failed(chatProblem(error, fallback: L("Couldn’t load this research.")))
    }
  }

  private func loadMore() async {
    guard let asked = cursor, more != .loading else { return }
    more = .loading
    do {
      let page = try await api.page(
        researchRunsPath + "?cursor=" + ClientsLink.segment(asked), "GET", nil,
        forceNetwork: true)
      guard api.isActive, cursor == asked else { return }
      let known = Set(runs.map(\.id))
      runs += page["data"]["items"].items.filter { !known.contains($0.id) }
      let next = page["meta"]["nextCursor"].text
      cursor = next.isEmpty ? nil : next
      more = .more
    } catch {
      guard api.isActive else { return }
      more = .failed(chatProblem(error, fallback: L("Couldn’t load this research.")))
    }
  }
}
