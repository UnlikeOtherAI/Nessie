import NessieUI
import SwiftUI

struct FinancePayrollDetails: View {
  let session: FinanceSession

  var body: some View {
    FinanceRead(session: session, load: load) { data, current, refresh in
      FinanceScreen(refresh: { refresh() }, content: {
        if data["available"].yes {
          FinanceVerified(session: session, until: data["verifiedUntil"].text, current: current,
                          refresh: refresh) { valid in
            ForEach(data["employments"].items, id: \.id) { job in
              FinanceEmployment(session: session, job: job, current: valid, refresh: refresh)
            }
          }
        } else { NessieEmptyState(payrollCopy("notFound")) }
      })
    }
  }

  private func load() async throws -> ChatValue {
    let data = try await session.scoped("me/details")
    guard case .flag = data["available"], case .array(let jobs) = data["employments"],
      jobs.allSatisfy({ job in
        UUID(uuidString: job.id) != nil && job["requests"].items.allSatisfy { UUID(uuidString: $0.id) != nil }
      }) else { throw URLError(.badServerResponse) }
    return data
  }
}

private struct FinanceEmployment: View {
  let session: FinanceSession
  let job: ChatValue
  let current: () -> Bool
  let refresh: () -> Void
  @State private var editing = false
  @State private var busy = false
  @State private var errorKey: String?

  private var categories: [String] {
    let pending = job["requests"].items.filter { $0["decision"] == .null }.map { $0["category"].text }
    return ["name", "tax", "other"].filter { !pending.contains($0) }
  }

  var body: some View {
    let employer = job["employer"].text
    let number = job["employeeNumber"].text
    NessieSection(employer.isEmpty ? payrollCopy("personNumber", ["number": number]) : employer) {
      NessieValueRow(payrollCopy("payNumber"), value: number)
      if !job["payslipName"].text.isEmpty {
        NessieValueRow(payrollCopy("details.category.name"), value: job["payslipName"].text)
      }
    }
    if job["term"] == .null {
      NessieNotice(payrollCopy("needsTerms")).nessiePageMargin()
    } else {
      payrollTermSummary(job["term"])
      if !job["tax"].items.isEmpty {
        NessieSection(payrollCopy("details.tax")) {
          ForEach(job["tax"].items, id: \.self) { fact in taxRow(fact) }
        }
      }
    }
    if !categories.isEmpty {
      if editing {
        PayrollCorrection(categories: categories, cancel: { editing = false }, submit: { body in
          var request = body
          request["employeeId"] = job.id
          send("", body: request)
        })
        .disabled(busy || errorKey == "employee.uncertain")
      } else {
        NessieButton(payrollCopy("details.request"), fullWidth: true) { editing = true }
          .disabled(busy).nessiePageMargin()
      }
    }
    if let errorKey { NessieErrorState(financeCopy(errorKey), layout: .inline, retry: refresh) }
    if !job["requests"].items.isEmpty { changes }
  }

  private func taxRow(_ fact: ChatValue) -> some View {
    let key = "payrollPolicy.fields." + job["term"]["country"].text + "." + fact["key"].text
    let raw: String
    let fallback: String
    switch fact["value"] {
    case .flag(let yes):
      raw = String(yes)
      fallback = payrollCopy(yes ? "details.yes" : "details.no")
    case .number(let value):
      raw = NSNumber(value: value).stringValue
      fallback = raw
    default:
      raw = fact["value"].text
      fallback = raw
    }
    let label = financeCopy(key + ".label")
    let choice = key + ".choices.v" + raw.replacingOccurrences(of: ".", with: "_")
    let translated = financeCopy(choice)
    let value = translated == choice ? fallback : translated
    return NessieValueRow(label == key + ".label" ? fact["label"].text : label,
                          value: value + " · " + financeDate(fact["effectiveOn"].text))
  }

  @ViewBuilder private var changes: some View {
    NessieSectionHeader(payrollCopy("details.requests"))
    ForEach(job["requests"].items, id: \.id) { request in
      FinanceChangeRequest(request: request)
      if request["decision"] == .null {
        NessieButton(payrollCopy("details.withdraw"), fullWidth: true) {
          send("/" + job.id + "/" + request.id + "/withdraw", body: [:])
        }
        .disabled(busy || errorKey == "employee.uncertain")
        .nessiePageMargin()
      }
    }
  }

  private func send(_ path: String, body: [String: Any]) {
    guard current(), !busy else { return }
    busy = true
    errorKey = nil
    Task {
      defer { busy = false }
      do {
        try await session.api.get("/api/v1/finance/me/details/requests" + path, "POST", body)
        refresh()
      } catch {
        if let code = (error as? ChatFailure)?.status, [401, 403, 404, 409].contains(code) {
          refresh()
        } else { errorKey = financeFailure(error) }
      }
    }
  }
}

struct FinanceChangeRequest: View {
  let request: ChatValue

  var body: some View {
    let decision = request["decision"].text
    NessieSection(payrollCopy("details.category." + request["category"].text)) {
      if !request["correction"].text.isEmpty {
        NessieValueRow(payrollCopy("details.correction"), value: request["correction"].text)
      }
      if !request["effectiveOn"].text.isEmpty {
        NessieValueRow(payrollCopy("from"), value: financeDate(request["effectiveOn"].text))
      }
      NessieValueRow(payrollCopy("details.sentOn"), value: financeDate(String(request["requestedAt"].text.prefix(10))))
      let date = request["resolvedAt"].text
      let label = payrollCopy("details.decision." + (decision.isEmpty ? "pending" : decision))
      NessieValueRow(payrollCopy("details.status"), value: label + (date.isEmpty ? "" : " · " + financeInstant(date)))
      if !request["declineReason"].text.isEmpty {
        NessieValueRow(payrollCopy("details.reason"), value: request["declineReason"].text)
      }
    }
  }
}

private struct PayrollCorrection: View {
  let categories: [String]
  let cancel: () -> Void
  let submit: ([String: Any]) -> Void
  @State private var category = ""
  @State private var correction = ""
  @State private var day = ""
  @State private var key = UUID().uuidString.lowercased()

  private var text: String { correction.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieFormField(payrollCopy("details.whatChanged"), isRequired: true) {
        NessieSelect(financeCopy("cash.choose"), selection: $category,
                     options: categories.map { NessieOption($0, payrollCopy("details.category." + $0)) })
      }
      NessieFormField(payrollCopy("details.correction"), isRequired: true) {
        NessieTextArea(payrollCopy("details.correction"), text: $correction)
      }
      FinanceOptionalDay(label: payrollCopy("details.effectiveOptional"), value: $day)
      NessieNotice(payrollCopy("details.requestHelp"))
      NessieButton(payrollCopy("details.send"), variant: .primary, fullWidth: true) {
        var body = ["key": key, "category": category, "correction": text]
        if !day.isEmpty { body["effectiveOn"] = day }
        submit(body)
      }.disabled(!categories.contains(category) || text.isEmpty || text.utf16.count > 500)
      NessieButton(L("Cancel"), fullWidth: true, action: cancel)
    }
    .onChange(of: [category, correction, day]) { _, _ in key = UUID().uuidString.lowercased() }
    .nessiePageMargin()
    .financeUnsaved(!category.isEmpty || !correction.isEmpty || !day.isEmpty)
  }
}

struct FinanceOptionalDay: View {
  let label: String
  @Binding var value: String

  var body: some View {
    let format = DateFormatter.financeDay
    NessieSection {
      NessieSwitchRow(label, isOn: Binding(get: { !value.isEmpty }, set: {
        value = $0 ? format.string(from: Date()) : ""
      }))
      if !value.isEmpty {
        NessieDateField(label, selection: Binding(get: { format.date(from: value) ?? Date() },
                                                 set: { value = format.string(from: $0) }))
      }
    }
  }
}

func payrollTermSummary(_ term: ChatValue) -> some View {
  let department = term["departmentName"].text
  return NessieSection {
    NessieValueRow(payrollCopy("from"), value: financeDate(term["effectiveOn"].text))
    NessieValueRow(payrollCopy("jobTitle"), value: term["jobTitle"].text)
    NessieValueRow(payrollCopy("department"), value: department.isEmpty ? payrollCopy("unassigned") : department)
    NessieValueRow(payrollCopy("basePay"), value: financeAmount(term, amount: term["basePay"].text))
    NessieValueRow(payrollCopy("frequency"), value: payrollCopy(term["frequency"].text))
    NessieValueRow(payrollCopy("country"), value: term["country"].text)
  }
}
