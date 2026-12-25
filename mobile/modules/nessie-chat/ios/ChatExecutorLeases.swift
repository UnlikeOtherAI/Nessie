import NessieUI
import SwiftUI

extension Notification.Name {
  /// A computer lease of this person changed, or changes may have been missed.
  static let chatExecutorLeasesChanged = Notification.Name("nessie.chat.executorLeasesChanged")
}

/// The person's own leases in this conversation: that an agent can still reach their computer's local apps,
/// and End. A composer shows only what its own messages would carry (`root` is the reply panel's root); the
/// run sheet shows everything held in the thread.
@MainActor struct ChatExecutorLeases: View {
  /// The longest a shown expiry is trusted: the window moves with every command, and nothing says so.
  private static let recheck = 300.0

  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let thread: String
  var root: String?
  let agents: [ChatValue]
  var everything = false

  @State private var held: [ChatValue] = []
  @State private var revision = 0
  @State private var ending: String?
  @State private var failed: String?

  private var leases: [ChatValue] {
    everything ? held : held.filter { $0["wholeThread"].yes || (root != nil && $0["rootMessageId"].text == root) }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      ForEach(leases, id: \.id) { lease in row(lease) }
    }
    .task(id: thread + "/" + String(revision)) { await read() }
    .onReceive(NotificationCenter.default.publisher(for: .chatExecutorLeasesChanged)) { _ in revision += 1 }
  }

  private func row(_ lease: ChatValue) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      HStack(spacing: 8) {
        Text(line(lease)).font(.footnote).foregroundStyle(palette.text)
        Spacer(minLength: 0)
        NessieButton(L("lease.end"), size: .compact) { end(lease) }
          .disabled(ending != nil)
          .accessibilityLabel(String(format: L("lease.endOnComputer"), lease["executorLabel"].text))
      }
      if failed == lease.id {
        Text(L("lease.endFailed")).font(.caption).foregroundStyle(palette.danger)
      }
    }
  }

  private func line(_ lease: ChatValue) -> String {
    let executor = lease["executorLabel"].text
    let until = ChatExecutorLeases.clock(lease["expiresAt"].text)
    let agent = agents.first { $0.id == lease["agentId"].text }?.label
    if everything {
      return String(format: L("lease.description"), agent ?? L("lease.agent"), executor, until)
    }
    let several = Set(leases.map { $0["agentId"].text }).count > 1
    return [several ? agent : nil, executor, L("lease.localApps"), String(format: L("lease.until"), until)]
      .compactMap { $0 }.joined(separator: " · ")
  }

  private static func clock(_ raw: String) -> String {
    guard let date = chatDate(raw) else { return "" }
    return date.formatted(.dateTime.hour(.twoDigits(amPM: .abbreviated)).minute(.twoDigits)
      .locale(localizedChat.withLock { $0.locale }))
  }

  /// Reads the leases, then again when the soonest one would pass.
  private func read() async {
    guard !thread.isEmpty else { return }
    while !Task.isCancelled {
      var allowed = CharacterSet.urlQueryAllowed
      allowed.remove(charactersIn: "&=+?")
      let query = thread.addingPercentEncoding(withAllowedCharacters: allowed) ?? thread
      guard let answer = try? await api.get("/api/v1/executors/executor-leases?threadId=" + query) else { return }
      held = answer.items
      guard let soonest = held.compactMap({ chatDate($0["expiresAt"].text) }).min() else { return }
      let wait = min(max(soonest.timeIntervalSinceNow + 1, 1), ChatExecutorLeases.recheck)
      do { try await Task.sleep(for: .seconds(wait)) } catch { return }
    }
  }

  private func end(_ lease: ChatValue) {
    ending = lease.id
    failed = nil
    Task {
      defer { ending = nil }
      do {
        try await api.get("/api/v1/executors/executor-leases/" + lease.id + "/end", "POST", [:])
        revision += 1
      } catch {
        if api.isActive, !(error is CancellationError) { failed = lease.id }
      }
    }
  }
}
