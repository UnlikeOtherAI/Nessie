import NessieUI
import SwiftUI

struct PayrollWorker: View {
  let scope: PayrollScope
  let person: String
  @State private var editing = false
  private var run: ChatValue { scope.run }
  private var entry: ChatValue { scope.person("entries", person) }
  private var excluded: ChatValue { scope.person("excludedPeople", person) }
  private var participant: ChatValue {
    [entry, excluded, scope.person("outstandingPeople", person)].first { $0 != .null } ?? .null
  }
  private var overlaps: [ChatValue] { run["overlappingPay"].items.filter { $0["employeeId"].text == person } }
  private var offer: ChatValue {
    let row = scope.person("overlapReviews", person)
    return row == .null ? .null : .object(["periodId": row["periodId"], "entryIds": row["entryIds"]])
  }
  private var editable: Bool {
    scope.book.allows("entry") && scope.draft && excluded == .null && (overlaps.isEmpty || offer != .null)
  }

  var body: some View {
    PayrollOriginal(scope: scope, needed: entry == .null) { original in
      let prior = original["entries"].items.first { $0["employeeId"].text == person } ?? .null
      let row = participant == .null ? prior : participant
      if row == .null {
        NessieEmptyState(payrollCopy("notFound"))
      } else {
        NessieSection(payName(row)) {
          NessieListRow(payrollTitle(run), subtitle: payrollCopy(run["status"].text), accessory: .chevron) {
            scope.open(scope.runPath)
          }
          if editable && !editing {
            NessieButton(payrollCopy(offer == .null ? "enterAmounts" : "enterRemaining"), variant: .primary) {
              editing = true
            }
          }
          PayrollParticipation(scope: scope, person: participant)
          followUp
        }
        if prior != .null {
          NessieSection { scope.link("openOriginal", runsRoot + "/" + original.id) }
          PayrollLines(scope: scope, entry: prior)
        }
        decisions
        amounts
        links
      }
    }
  }

  private func matches(_ row: ChatValue) -> Bool {
    ["employerId", "startOn", "endOn", "currency"].allSatisfy { row[$0] == run[$0] }
  }

  @ViewBuilder private var followUp: some View {
    if scope.home["deferredPeople"].items.contains(where: {
      $0["periodId"].text == run.id && $0["employeeId"].text == person
    }) {
      if let row = scope.home["periods"].items.first(where: {
        $0["correctsPeriodId"] == .null && $0["status"].text != "finalized" && matches($0)
      }) {
        scope.link("openFollowUp", runsRoot + "/" + row.id)
      } else {
        scope.link("startSamePeriod", runsRoot + "/new?from=" + run.id + "&person=" + person)
      }
    }
  }

  private var overlapHint: String {
    if offer != .null { return "reviewDeferredBalance" }
    if overlaps.contains(where: { $0["reserved"].yes }) { return "deferredElsewhere" }
    let awaiting = scope.home["deferredPeople"].items.contains { $0["employeeId"].text == person && matches($0) }
    return awaiting ? "finishOverlap" : "overlapReview"
  }

  @ViewBuilder private var decisions: some View {
    if excluded != .null, let item = run["participationHistory"].items.last(where: {
      $0["employeeId"].text == person
    }), item["reviewedPay"] != .null {
      NessieSection {
        NessieValueRow(payrollCopy("payFullyCovered"), value: item["reason"].text)
        ReviewedPayslips(scope: scope, review: item["reviewedPay"])
      }
    }
    if !overlaps.isEmpty {
      NessieSection {
        NessieNotice(payrollCopy(overlapHint))
        ForEach(overlaps, id: \.self) { row in
          let prefix = row["adjustment"].yes ? payrollCopy("correction") + " · " : ""
          NessieListRow(prefix + payPeriod(row), accessory: .chevron) {
            let other = runsRoot + "/" + row["periodId"].text + "/people/" + person
            scope.open(row["entryId"] == .null ? other : staffRoot + "/payslips/" + row["entryId"].text)
          }
        }
        if offer != .null && !editing { PayrollParticipation(scope: scope, person: participant, reviewed: offer) }
      }
    }
  }

  @ViewBuilder private var amounts: some View {
    if editing && editable {
      PayrollEntryForm(scope: scope, person: person, entry: entry, reviewed: offer) { editing = false }
    } else {
      if entry != .null {
        if entry["source"]["reviewedPay"] != .null {
          NessieSection { ReviewedPayslips(scope: scope, review: entry["source"]["reviewedPay"]) }
        }
        PayrollLines(scope: scope, entry: entry)
      } else if overlaps.isEmpty {
        NessieNotice(payrollCopy(excluded == .null ? "needsAmounts" : "excluded")).nessiePageMargin()
      }
      if editable && offer == .null && !scope.correction { PayrollCalculation(scope: scope, person: person) }
    }
  }

  private var links: some View {
    NessieSection {
      if scope.book.people.contains(where: { $0.id == person && $0["employerId"] == run["employerId"] }) {
        scope.link("tax", peopleRoot + "/" + person + "?tab=tax")
      }
      if scope.finished && entry != .null { scope.link("openSlip", staffRoot + "/payslips/" + entry.id) }
    }
  }
}

private struct PayrollLines: View {
  let scope: PayrollScope
  let entry: ChatValue

  var body: some View {
    ForEach(["earning", "deduction", "employerLiability"], id: \.self) { kind in
      let lines = entry["lines"].items.filter { $0["kind"].text == kind }
      if !lines.isEmpty {
        NessieSection(payrollCopy(kind)) {
          ForEach(lines.indices, id: \.self) { index in
            let line = lines[index]
            NessieValueRow(line["label"].text, value: scope.money(line["amount"].text))
          }
        }
      }
    }
    NessieSection {
      NessieValueRow(payrollCopy("net"), value: scope.money(entry["net"].text))
      NessieValueRow(payrollCopy("source"), value: entry["sourceReference"].text)
      let source = entry["source"]
      if source["kind"].text == "calculated" {
        NessieNotice(payrollCopy("rules", ["version": source["rulesVersion"].text]))
      } else { NessieNotice(payrollCopy("entered")) }
    }
  }
}
