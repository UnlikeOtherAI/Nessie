import NessieUI
import SwiftUI

/// The Finance tab's first screen on a phone. The sections this person could open last time are there at
/// once, and each visit asks again behind them. The list names no amount and no record, and every page it
/// leads to admits the person by itself.
struct FinanceRootPage: View {
  private struct Visit: Equatable {
    let session: ObjectIdentifier?
    let attempt: Int
    let inFront: Bool
  }

  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.scenePhase) private var phase
  /// Nil until the app has its session: the rows it kept need none.
  let api: ChatAPI?
  let visible: Bool
  let keep: (ChatValue) -> Void
  let navigate: (String) -> Void

  @State private var allowed: Set<String>
  @State private var latest: FinanceMenuData?
  /// The terms this person still has to accept.
  @State private var terms: ChatValue?
  @State private var errorKey: String?
  @State private var attempt = 0

  init(
    api: ChatAPI?, visible: Bool, kept: ChatValue?, keep: @escaping (ChatValue) -> Void,
    navigate: @escaping (String) -> Void
  ) {
    self.api = api
    self.visible = visible
    self.keep = keep
    self.navigate = navigate
    _allowed = State(initialValue: Set((kept?.items ?? []).map(\.text)))
  }

  private var inFront: Bool { visible && phase == .active }

  /// A read that fails leaves the rows that are up.
  private var state: NessieLoadPhase<Set<String>> {
    if !allowed.isEmpty { return .loaded(allowed) }
    if let errorKey { return .failed(financeCopy(errorKey)) }
    return .loading
  }

  var body: some View {
    Group {
      if let api, let terms {
        FinanceTerms(
          api: api, document: terms, path: "/finance", decline: { navigate("/channels") }, refresh: { attempt += 1 }
        )
        .id(terms["contentSha256"].text)
      } else {
        NessieScreen(surface: .grouped, onRefresh: read) {
          NessieLoadState(state, skeleton: .list, retry: { attempt += 1 }, content: { allowed in
            if latest?.failed == true {
              NessieErrorState(financeSummaryCopy("state.unavailable"), layout: .inline, retry: { attempt += 1 })
            }
            FinanceMenuRows(allowed: allowed) { navigate(latest?.address($0) ?? $0) }
          })
        }
      }
    }
    .nessieTheme(palette.conversationTheme)
    .environment(\.nessieStrings, palette.conversationStrings)
    .task(id: Visit(session: api.map(ObjectIdentifier.init), attempt: attempt, inFront: inFront)) { await read() }
  }

  @MainActor private func read() async {
    guard let api, inFront else { return }
    errorKey = nil
    let revision = api.credentialRevision
    do {
      guard let route = FinanceRoute("/finance"), let admitted = try await FinanceAdmitted.read(api) else {
        return close("financeNativeSummary.state.denied")
      }
      guard admitted.terms["accepted"].yes else {
        close(nil)
        terms = admitted.terms["document"]
        return
      }
      terms = nil
      let session = FinanceSession(
        api: api, route: route, action: { _, address in navigate(address) }, revision: revision,
        sessionID: admitted.sessionID)
      let data = try await FinanceMenuData.load(session, superAdmin: admitted.superAdmin)
      try Task.checkCancellation()
      // The access was renewed meanwhile: what was read under the old one counts for nothing.
      guard session.active else { return again(api) }
      latest = data
      if data.failed {
        // What could not be asked stays as it was.
        allowed.formUnion(data.allowed)
      } else {
        allowed = data.allowed
        keep(.array(data.allowed.sorted().map(ChatValue.string)))
      }
    } catch {
      guard !Task.isCancelled else { return }
      if api.isActive, api.credentialRevision != revision { return again(api) }
      errorKey = "terms.loadError"
    }
  }

  private func again(_ api: ChatAPI) {
    if api.isActive { attempt += 1 }
  }

  /// Nothing of the list stays for someone it is not open to now.
  private func close(_ reason: String?) {
    allowed = []
    latest = nil
    terms = nil
    errorKey = reason
    keep(.array([]))
  }
}
