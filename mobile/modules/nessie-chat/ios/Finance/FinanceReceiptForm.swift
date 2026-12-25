import NessieUI
import SwiftUI
import UniformTypeIdentifiers

struct FinanceReceiptForm: View {
  let session: FinanceSession
  let row: ChatValue?
  let current: () -> Bool
  let saved: (String) -> Void
  @EnvironmentObject private var files: FinanceFiles
  @State private var draft = FinanceReceiptDraft(row: nil, key: nil)
  @State private var loaded = false
  @State private var finished = false
  @State private var busy = false
  @State private var errorKey: String?
  @State private var autosave: Task<Void, Never>?

  private var slot: FinanceSlot? { ReceiptDraftStore.slot(session, row: row) }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if !loaded {
        NessieSpinner(financeCopy("cash.loading"))
      } else if draft.uncertain {
        NessieNotice(financeCopy("employee.uncertain"), tone: .warning)
        NessieButton(financeCopy("employee.check"), variant: .primary, fullWidth: true,
                     isLoading: busy, action: check)
      } else {
        if row == nil {
          ReceiptCapture(session: session, path: "me/receipts/scan", draft: $draft, busy: $busy, current: current)
            .id(draft.source?.bytes)
        }
        if draft.source != nil || row != nil {
          ReceiptFields(draft: $draft, personal: true)
          NessieButton(financeCopy("employee.submit"), variant: .primary, fullWidth: true,
                       isLoading: busy, action: submit)
        }
      }
      if let errorKey { NessieErrorState(financeCopy(errorKey), layout: .inline) }
    }
    .disabled(busy || finished)
    .nessiePageMargin()
    .task {
      guard !loaded else { return }
      if let slot, let stored = await ReceiptDraftStore.shared.load(slot) {
        draft = stored
      } else {
        draft = FinanceReceiptDraft(row: row, key: session.route.params["draft"])
      }
      loaded = true
      receive()
    }
    .onChange(of: files.selection) { _, _ in receive() }
    .onChange(of: draft) { _, value in
      guard loaded, let slot, !finished, !busy else { return }
      autosave?.cancel()
      autosave = Task {
        do {
          try await ReceiptDraftStore.shared.write(slot, value)
        } catch {
          if !Task.isCancelled { errorKey = "employee.deviceDraft" }
        }
      }
    }
  }

  private func receive() {
    guard loaded, !busy, !draft.uncertain, row == nil, let selection = files.selection else { return }
    draft.replace(selection)
    files.selection = nil
    errorKey = nil
  }

  private func finish(_ identifier: String) async throws {
    guard UUID(uuidString: identifier) != nil else { throw URLError(.badServerResponse) }
    finished = true
    autosave?.cancel()
    if let slot { try? await ReceiptDraftStore.shared.write(slot, nil) }
    if session.active { saved(identifier) }
  }

  private func check() {
    guard current(), !busy else { return }
    busy = true
    errorKey = nil
    Task {
      defer { busy = false }
      do {
        let evidence = try await session.api.get("/api/v1/finance/me/receipts/requests/" + draft.key)
        guard case .object(let data) = evidence, let receipt = data["receipt"] else {
          throw URLError(.badServerResponse)
        }
        if receipt == .null { draft.uncertain = false } else { try await finish(receipt.id) }
      } catch { errorKey = "cash.unavailable" }
    }
  }

  private func submit() {
    guard current(), !busy, !draft.uncertain else { return }
    guard let facts = draft.facts else { errorKey = "cash.invalid"; return }
    busy = true
    errorKey = nil
    Task {
      defer { busy = false }
      do {
        let path = "/api/v1/finance/me/receipts"
        if let row {
          try await session.api.get(path + "/" + row.id + "/resend", "POST",
                                    ["revision": row["revision"].count, "facts": facts])
          try await finish(row.id)
        } else if let source = draft.source {
          autosave?.cancel()
          draft.uncertain = true
          if let slot { try await ReceiptDraftStore.shared.write(slot, draft) }
          guard current() else { return }
          let result = try await session.api.get(path, "POST",
                                                 ["key": draft.key, "facts": facts, "source": source.payload])
          try await finish(result.id)
        }
      } catch {
        if (error as? ChatFailure)?.refusedDefinitively == true { draft.uncertain = false }
        errorKey = financeFailure(error)
      }
    }
  }
}

extension DateFormatter {
  static var financeDay: DateFormatter {
    let format = DateFormatter()
    format.locale = Locale(identifier: "en_US_POSIX")
    format.dateFormat = "yyyy-MM-dd"
    format.isLenient = false
    return format
  }
}
