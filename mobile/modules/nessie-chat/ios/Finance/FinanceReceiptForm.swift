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
  @State private var scanKey = ""
  @State private var errorKey: String?
  @State private var autosave: Task<Void, Never>?

  private var slot: String? { ReceiptDraftStore.slot(session, row: row) }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if !loaded {
        NessieSpinner(financeCopy("cash.loading"))
      } else if draft.uncertain {
        NessieNotice(financeCopy("employee.uncertain"), tone: .warning)
        NessieButton(financeCopy("employee.check"), variant: .primary, fullWidth: true,
                     isLoading: busy, action: check)
      } else {
        if row == nil { original }
        if draft.source != nil || row != nil {
          fields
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

  @ViewBuilder private var original: some View {
    if UIImagePickerController.isSourceTypeAvailable(.camera) {
      NessieButton(financeCopy("cash.photographReceipt"), fullWidth: true) { files.camera = true }
    }
    NessieButton(financeCopy("cash.chooseOriginal"), fullWidth: true) { files.picking = true }
    if files.failed { NessieErrorState(financeCopy("cash.receiptFile"), layout: .inline) }
    if let file = draft.source {
      NessieAttachmentPill(name: file.filename)
      if file.mime != "application/xml" {
        FinanceOriginalPreview(file: file).id(file.bytes)
        Text(financeCopy(scanKey.isEmpty ? "cash.scanConsent" : scanKey)).nessieText(.body, .inkMuted)
        if scanKey != "cash.scanState.review" {
          NessieButton(financeCopy("cash.scanDetails"), action: scan)
        }
      }
    }
  }

  private func value(_ key: String) -> Binding<String> {
    Binding(get: { draft[key] }, set: { draft[key] = $0 })
  }

  private var fields: some View {
    Group {
      field("merchant")
      NessieFormField(financeCopy("cash.date"), isRequired: true) {
        let format = DateFormatter.financeDay
        if draft["date"].isEmpty {
          NessieButton(financeCopy("cash.choose"), fullWidth: true) { draft["date"] = format.string(from: Date()) }
        } else {
          NessieDateField(financeCopy("cash.date"), selection: Binding(
            get: { format.date(from: draft["date"]) ?? Date() },
            set: { draft["date"] = format.string(from: $0) }
          ))
        }
      }
      field("amount", required: true)
      field("vatAmount")
      field("description", required: true)
      NessieFormField(financeCopy("cash.currency"), isRequired: true) {
        NessieSelect(financeCopy("cash.choose"), selection: value("currency"),
                     options: FinanceReceiptDraft.currencies.map { NessieOption($0, $0) })
      }
      NessieFormField(financeCopy("employee.whoPaid"), isRequired: true) {
        NessieSelect(financeCopy("cash.choose"), selection: value("paidBy"), options: [
          NessieOption("employee", financeCopy("employee.personal")),
          NessieOption("company", financeCopy("employee.company"))
        ])
      }
    }
  }

  private func field(_ key: String, required: Bool = false) -> some View {
    NessieFormField(financeCopy("cash." + key), isRequired: required) {
      NessieTextField(financeCopy("cash." + key), text: value(key))
        .keyboardType(key == "amount" || key == "vatAmount" ? .decimalPad : .default)
    }
  }

  private func receive() {
    guard loaded, !busy, !draft.uncertain, row == nil, let selection = files.selection else { return }
    draft.replace(selection)
    files.selection = nil
    scanKey = ""
    errorKey = nil
  }

  private func scan() {
    guard let source = draft.source, current(), !busy else { return }
    busy = true
    scanKey = "cash.scanState.reading"
    Task {
      defer { busy = false }
      do {
        let result = try await session.scoped("me/receipts/scan", body: source.payload)
        guard source == draft.source else { return }
        let facts = result["facts"]
        guard facts["supplier"] != .null || facts["money"] != .null || facts["date"] != .null
        else { scanKey = "cash.scanState.manual"; return }
        draft.fill(from: facts)
        scanKey = "cash.scanState.review"
      } catch {
        scanKey = (error as? ChatFailure)?.code == "FINANCE_CASH_RECEIPT_CREDITS"
          ? "cash.receiptCredits" : "cash.scanState.manual"
      }
    }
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
