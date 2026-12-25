import NessieUI
import SwiftUI

func payrollCopy(_ key: String, _ values: [String: String] = [:]) -> String {
  financeCopy("financePayroll." + key, values)
}

struct FinancePayslips: View {
  let session: FinanceSession
  private var recordID: String? { session.route.recordID }

  var body: some View {
    FinanceRead(session: session, load: load) { data, current, refresh in
      FinanceScreen(refresh: { refresh() }, content: {
        if data["available"] == .flag(false) {
          NessieEmptyState(payrollCopy("notFound"))
        } else {
          FinanceVerified(session: session, until: data["verifiedUntil"].text, current: current,
                          refresh: refresh) { valid in
            if let recordID {
              FinancePayslipDocument(
                session: session, slip: data["view"], download: "me/payslips/" + recordID, current: valid
              )
            } else {
              NessieSection(financeCopy("employee.payslips")) {
                ForEach(data["rows"].items, id: \.id) { row in
                  NessieListRow(payrollPeriod(row), subtitle: row["adjustment"].yes ? payrollCopy("correction") : nil,
                                accessory: .chevron) {
                    if valid() { session.open("/finance/live/me/payslips/" + row.id) }
                  }
                }
              }
            }
          }
        }
      })
    }
  }

  private func load() async throws -> ChatValue {
    let list = try await session.scoped("me/payslips")
    guard case .flag = list["available"], case .array(let rows) = list["rows"],
      rows.allSatisfy({ UUID(uuidString: $0.id) != nil }) else { throw URLError(.badServerResponse) }
    guard let recordID, let expiry = workDate(list["verifiedUntil"].text), expiry > Date() else { return list }
    do {
      let data = try await session.scoped("me/payslips/" + recordID + "/detail")
      guard let until = workDate(data["verifiedUntil"].text), until <= expiry,
        case .array = data["view"]["lines"], !data["view"]["currency"].text.isEmpty
      else { throw URLError(.badServerResponse) }
      return data
    } catch let error as ChatFailure where error.code == "PAYSLIP_CONFIRMATION_REQUIRED" {
      return .null
    }
  }
}

private func payrollPeriod(_ row: ChatValue) -> String {
  financeDate(row["startOn"].text) + " – " + financeDate(row["endOn"].text)
}

struct FinancePayslipDocument: View {
  let session: FinanceSession
  let slip: ChatValue
  let download: String?
  let current: () -> Bool

  private var source: String {
    switch slip["basis"].text {
    case "calculated": return "calculated"
    case "provider_import": return "payslipFromProvider"
    default: return "entered"
    }
  }

  var body: some View {
    NessieSection(payrollCopy(slip["adjustment"].yes ? "correction" : "payslip")) {
      NessieValueRow(payrollCopy("net"), value: financeAmount(slip, amount: slip["net"].text))
        .secretOnScreen()
      if !slip["employer"].text.isEmpty { NessieValueRow(payrollCopy("employer"), value: slip["employer"].text) }
      if !slip["workerName"].text.isEmpty {
        NessieValueRow(payrollCopy("payslipWorkerName"), value: slip["workerName"].text)
      }
      NessieValueRow(payrollCopy("payNumber"), value: slip["employeeNumber"].text)
      NessieValueRow(payrollCopy("jobTitle"), value: slip["jobTitle"].text)
      NessieValueRow(payrollCopy("period"), value: payrollPeriod(slip))
      NessieValueRow(payrollCopy("payOn"), value: financeDate(slip["payOn"].text))
      NessieValueRow(payrollCopy("gross"), value: financeAmount(slip, amount: slip["gross"].text))
    }
    ForEach(["earning", "deduction", "employerLiability"], id: \.self) { kind in
      let lines = slip["lines"].items.filter { $0["kind"].text == kind }
      if !lines.isEmpty {
        NessieSection(payrollCopy(kind)) {
          ForEach(lines.indices, id: \.self) { index in
            NessieValueRow(lines[index]["label"].text, value: financeAmount(slip, amount: lines[index]["amount"].text))
          }
        }
      }
    }
    NessieNotice(payrollCopy(source)).nessiePageMargin()
    if let download {
      let prefix = slip["adjustment"].yes ? "payslip-adjustment-" : "payslip-"
      let name = prefix + slip["startOn"].text + "-to-" + slip["endOn"].text + ".txt"
      FinanceDownload(session: session, title: payrollCopy("download"), name: name, path: download, current: current)
    }
  }
}

/// A payroll proof can end between two page renewals. Expire the document and
/// every action at the earlier deadline, without waiting for another network reply.
struct FinanceVerified<Content: View>: View {
  let session: FinanceSession
  let until: String
  let current: () -> Bool
  let refresh: () -> Void
  @ViewBuilder let content: (@escaping () -> Bool) -> Content
  @State private var expired: String?

  var body: some View {
    if let end = workDate(until), Date() < end, expired != until {
      content { current() && Date() < end && expired != until }
        .task(id: until) {
          try? await Task.sleep(for: .seconds(max(0, end.timeIntervalSinceNow)))
          if !Task.isCancelled { expired = until }
        }
    } else {
      PayrollConfirmation(session: session, current: current, refresh: refresh)
    }
  }
}

struct PayrollConfirmation: View {
  let session: FinanceSession
  let current: () -> Bool
  let refresh: () -> Void
  @State private var challenge: ChatValue?
  @State private var first = ""
  @State private var second = ""
  @State private var failed = false
  @State private var busy = false

  private var needsSecond: Bool { challenge?["twoFactorRequired"].yes == true }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieNotice(financeCopy("employee.codeHelp"), title: financeCopy("employee.confirm"))
      if challenge != nil {
        if !busy && !failed { NessieNotice(financeCopy("employee.codeSent")) }
        codeField("code", $first).textContentType(.oneTimeCode)
        if needsSecond { codeField("second", $second) }
      }
      if failed { NessieErrorState(financeCopy("employee.verificationError"), layout: .inline) }
      NessieButton(financeCopy(challenge == nil ? "employee.sendCode" : "employee.verify"),
                   variant: .primary, fullWidth: true) { confirm(send: challenge == nil) }
        .disabled(challenge != nil && (first.count != 6 || (needsSecond && second.count != 6)))
      if challenge != nil {
        NessieButton(financeCopy("employee.resend"), fullWidth: true) { confirm(send: true) }
      }
    }
    .disabled(busy)
    .nessiePageMargin()
  }

  private func codeField(_ key: String, _ text: Binding<String>) -> some View {
    let label = financeCopy("employee." + key)
    return NessieFormField(label, isRequired: true) {
      NessieTextField(label, text: Binding(get: { text.wrappedValue }, set: { value in
        text.wrappedValue = String(value.filter { $0.isASCII && $0.isNumber }.prefix(6))
      }), isSecure: true).keyboardType(.numberPad)
        .secretOnScreen(!text.wrappedValue.isEmpty)
    }
  }

  private func confirm(send: Bool) {
    guard !busy, current() else { return }
    busy = true
    failed = false
    var body = [String: Any]()
    if !send, let challenge {
      var verification = ["challengeId": challenge["challengeId"].text, "code": first]
      if needsSecond { verification["twoFactorCode"] = second }
      body["verification"] = verification
    }
    first = ""
    second = ""
    Task {
      defer { busy = false }
      do {
        let data = try await session.api.get("/api/v1/finance/me/payslips/verification", "POST", body)
        guard current() else { return }
        if send {
          guard UUID(uuidString: data["challengeId"].text) != nil, case .flag = data["twoFactorRequired"],
            workDate(data["expiresAt"].text) != nil else { throw URLError(.badServerResponse) }
          challenge = data
        } else {
          challenge = nil
          refresh()
        }
      } catch { failed = true }
    }
  }
}
