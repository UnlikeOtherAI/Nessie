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
  @State private var failure: String?
  @State private var task: Task<Void, Never>?

  var body: some View {
    NessieSection {
      NessieListRow(title, subtitle: name, accessory: .chevron) { download() }.disabled(busy)
    }
    .sheet(item: $shared, onDismiss: cleanup) { file in CompanionShareSheet(url: file.url) }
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
        try await session.api.download("/api/v1/finance/" + path, to: file.url)
        guard current(), !Task.isCancelled else { return }
        temporary = file
        shared = file
      } catch {
        guard current(), !Task.isCancelled else { return }
        let error = error as? ChatFailure
        switch error?.code {
        case "FINANCE_PAYROLL_CONFIRMATION_REQUIRED": failure = "cashReports.confirmPayrollDownload"
        case "FINANCE_PAYROLL_RECIPIENT_CHANGED": failure = "cashReports.payrollRecipientChanged"
        case "FINANCE_NATIVE_APPROVAL_REQUIRED": failure = "cashReports.payrollApproval"
        default: failure = error?.status == 403 ? "cash.denied" : "cashReports.exportFailed"
        }
      }
    }
  }
}
