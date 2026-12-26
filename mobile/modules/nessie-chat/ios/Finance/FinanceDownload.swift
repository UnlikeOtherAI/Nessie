import NessieUI
import QuickLook
import SwiftUI

struct FinanceDownload: View {
  let session: FinanceSession
  let title: String
  let name: String
  let path: String
  let current: () -> Bool
  var previewed: (() -> Void)?
  var artifact: FinanceArtifact?
  var saved: (() -> Void)?
  @State private var previewURL: URL?
  @State private var busy = false
  @State private var shared: CompanionFile?
  @State private var temporary: CompanionFile?
  @State private var failure: String?
  @State private var task: Task<Void, Never>?

  var body: some View {
    NessieSection {
      NessieListRow(title, subtitle: name, accessory: .chevron) { download() }.disabled(busy)
    }
    .sheet(item: $shared, onDismiss: {
      cleanup()
      if current() { saved?() }
    }, content: { file in CompanionShareSheet(url: file.url) })
    .filePreview($previewURL, api: session.api)
    .onChange(of: previewURL) { previous, next in
      if previous != nil && next == nil {
        if current() { previewed?() }
        cleanup()
      }
    }
    .onDisappear(perform: cleanup)
    if let failure {
      if failure == "cashReports.confirmPayrollDownload" {
        NessieNotice(financeCopy(failure)).nessiePageMargin()
        PayrollConfirmation(session: session, current: current, refresh: download)
      } else {
        NessieErrorState(financeCopy(failure), layout: .inline, retry: download)
      }
    }
  }

  private func cleanup() {
    task?.cancel()
    temporary?.remove()
    temporary = nil
  }

  private func download() {
    guard current(), !busy else { return }
    busy = true
    failure = nil
    task = Task {
      defer { busy = false }
      do {
        let file = try CompanionFile.destination(name: name)
        defer { if temporary?.id != file.id { file.remove() } }
        let resolved = try await artifact?.resolve(session)
        guard current(), !Task.isCancelled else { return }
        try await session.api.download("/api/v1/finance/" + (resolved?.0 ?? session.booked(path)), to: file.url)
        if let metadata = resolved?.1 { try await FinanceArtifact.verify(file.url, artifact: metadata) }
        guard current(), !Task.isCancelled else { return }
        temporary = file
        if previewed != nil {
          guard mediaKind(name: name) != nil || QLPreviewController.canPreview(file.url as NSURL) else {
            cleanup()
            failure = "evidence.previewRequired"
            return
          }
          previewURL = file.url
        } else { shared = file }
      } catch {
        guard current(), !Task.isCancelled else { return }
        let error = error as? ChatFailure
        switch error?.code {
        case "FINANCE_PAYROLL_CONFIRMATION_REQUIRED": failure = "cashReports.confirmPayrollDownload"
        case "FINANCE_PAYROLL_RECIPIENT_CHANGED": failure = "cashReports.payrollRecipientChanged"
        case "FINANCE_NATIVE_APPROVAL_REQUIRED": failure = "cashReports.payrollApproval"
        default: failure = error?.status == 403 ? "financeNativeSummary.state.denied" : "cashReports.exportFailed"
        }
      }
    }
  }
}
