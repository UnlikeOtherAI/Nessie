import NessieUI
import SwiftUI

struct FinanceDownload: View {
  let session: FinanceSession
  let title: String
  let name: String
  let path: String
  let current: () -> Bool
  @State private var busy = false
  @State private var shared: CompanionFile?
  @State private var temporary: CompanionFile?
  @State private var failed = false
  @State private var task: Task<Void, Never>?

  var body: some View {
    NessieSection {
      NessieListRow(title, subtitle: name, accessory: .chevron) { download() }.disabled(busy)
    }
    .sheet(item: $shared, onDismiss: cleanup) { file in CompanionShareSheet(url: file.url) }
    .onDisappear(perform: cleanup)
    if failed { NessieErrorState(financeCopy("cash.unavailable"), layout: .inline, retry: download) }
  }

  private func cleanup() {
    task?.cancel()
    temporary?.remove()
    temporary = nil
  }

  private func download() {
    guard current(), !busy else { return }
    busy = true
    failed = false
    task = Task {
      defer { busy = false }
      do {
        let data = try await session.api.bytes("/api/v1/finance/" + path)
        guard current(), !Task.isCancelled else { return }
        temporary = try CompanionFile.make(data, name: name)
        shared = temporary
      } catch { failed = !Task.isCancelled }
    }
  }
}
