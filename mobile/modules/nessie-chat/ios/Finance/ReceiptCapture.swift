import NessieUI
import SwiftUI

struct ReceiptCapture: View {
  let session: FinanceSession
  let path: String
  @Binding var draft: FinanceReceiptDraft
  @Binding var busy: Bool
  let current: () -> Bool
  @EnvironmentObject private var files: FinanceFiles
  @State private var scanKey = ""

  var body: some View {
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

  private func scan() {
    guard let source = draft.source, current(), !busy else { return }
    busy = true
    scanKey = "cash.scanState.reading"
    Task {
      defer { busy = false }
      do {
        let result = try await session.scoped(path, body: source.payload)
        guard current(), source == draft.source else { return }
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
}

struct ReceiptFields: View {
  @Binding var draft: FinanceReceiptDraft
  let personal: Bool

  private func value(_ key: String) -> Binding<String> {
    Binding(get: { draft[key] }, set: { draft[key] = $0 })
  }

  var body: some View {
    Group {
      field("merchant")
      FinanceDayInput(label: financeCopy("cash.date"), value: value("date"), required: true)
      field("amount", required: true)
      field("vatAmount")
      field("description", required: true)
      NessieFormField(financeCopy("cash.currency"), isRequired: true) {
        NessieSelect(financeCopy("cash.choose"), selection: value("currency"),
                     options: FinanceReceiptDraft.currencies.map { NessieOption($0, $0) })
      }
      if personal {
        NessieFormField(financeCopy("employee.whoPaid"), isRequired: true) {
          NessieSelect(financeCopy("cash.choose"), selection: value("paidBy"), options: [
            NessieOption("employee", financeCopy("employee.personal")),
            NessieOption("company", financeCopy("employee.company"))
          ])
        }
      }
    }
  }

  private func field(_ key: String, required: Bool = false) -> some View {
    NessieFormField(financeCopy("cash." + key), isRequired: required) {
      NessieTextField(financeCopy("cash." + key), text: value(key))
        .keyboardType(key == "amount" || key == "vatAmount" ? .decimalPad : .default)
    }
  }
}
