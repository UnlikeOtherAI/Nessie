import NessieUI
import SwiftUI

extension PayrollScope {
  var run: ChatValue { book.detail }
  var runPath: String { runsRoot + "/" + run.id }
  var runVersion: Int { run["version"].count }
  var finished: Bool { run["status"].text == "finalized" }
  var draft: Bool { run["status"].text == "draft" }
  var correction: Bool { run["correctsPeriodId"] != .null }
  var correctable: Bool { finished && !correction && book.allows("correct") }
  var eligible: String? {
    if draft && run["canApprove"].yes && book.allows("approve") { return "approve" }
    if run["status"].text == "approved" && book.allows("finalize") { return "finalize" }
    return nil
  }

  func target(_ action: String) -> [String: Any] {
    ["action": action, "periodId": run.id, "version": runVersion]
  }

  var nextStep: String {
    if finished { return "finished" }
    if !draft { return eligible == "finalize" ? "finish" : "waitFinish" }
    if eligible != nil { return "approve" }
    let needsWork = !run["outstandingPeople"].items.isEmpty || !run["staleTermEmployeeIds"].items.isEmpty
    if !needsWork && run["needsOtherApprover"].yes { return "otherApprover" }
    if needsWork || run["entries"].items.isEmpty { return book.allows("entry") ? "prepare" : "waitPrepare" }
    return "waitApprove"
  }
}

func payCount(_ key: String, _ value: Int) -> String {
  let language = chatLocale().language.languageCode?.identifier
  let few = language == "cs" && (2...4).contains(value)
  let one = value == 1 || (language == "fr" && value == 0)
  return payrollCopy(key + (few ? "_few" : one ? "_one" : "_other"), ["count": String(value)])
}

struct PayrollReview: View {
  let scope: PayrollScope
  private var run: ChatValue { scope.run }
  @State private var reason = ""
  @State private var review: String?
  @State private var version = 0

  var body: some View {
    let route = scope.session.route
    let tab = route.params["tab"] ?? "people"
    let changes = run["differences"].items.count + run["participationHistory"].items.count
    if route.path.hasSuffix("/correct") {
      correction
    } else {
      summary
      actions
      PayrollTabs(scope: scope, path: scope.runPath, keys: ["people", "changes", "totals", "payments", "history"],
                  selected: tab, counts: ["changes": changes])
      switch tab {
      case "payments": PayrollPayments(scope: scope)
      case "totals": PayrollTotals(scope: scope)
      case "changes", "history": PayrollHistory(scope: scope, changes: tab == "changes")
      default: PayrollParticipants(scope: scope)
      }
    }
  }

  private var correction: some View {
    NessieSection(payrollCopy("correctRun")) {
      scope.link("period", scope.runPath)
      if scope.correctable {
        NessieNotice(payrollTitle(run))
        NessieNotice(payrollCopy("correctionHelp"))
        payField("reason", $reason).financeUnsaved(!reason.isEmpty)
        NessieButton(payrollCopy("createCorrection"), variant: .primary) {
          var command = scope.target("correct")
          command["reason"] = reason.trimmingCharacters(in: .whitespaces)
          scope.save(command) { scope.open(runsRoot + "/" + $0) }
        }.disabled(!validSetupText(reason, limit: 250))
      } else { NessieNotice(payrollCopy("denied")) }
    }
  }

  @ViewBuilder private var summary: some View {
    NessieSection(payrollTitle(run)) {
      scope.link("runs", staffRoot)
      let outside = run["outsideDepartmentCount"].count
      if outside > 0 { NessieNotice(payrollCopy("outsideDepartments", ["count": String(outside)])) }
      let version = payrollCopy("version", ["version": String(scope.runVersion)])
      NessieValueRow(payrollCopy(run["status"].text), value: version)
      NessieValueRow(payrollCopy("payOn"), value: financeDate(run["payOn"].text))
      if run["taxPayOn"] != .null && run["taxPayOn"] != run["payOn"] {
        NessieValueRow(payrollCopy("taxPayOn"), value: financeDate(run["taxPayOn"].text))
      }
      if scope.correction {
        NessieNotice(run["reason"].text)
        scope.link("openOriginal", runsRoot + "/" + run["correctsPeriodId"].text)
      }
      if !run["staleTermEmployeeIds"].items.isEmpty { NessieNotice(payrollCopy("staleRunTermsHelp")) }
      let outstanding = run["outstandingPeople"].items.count
      if outstanding > 0 { NessieNotice(payCount("outstanding", outstanding)) }
      if scope.finished && scope.session.route.params["tab"] != "payments" {
        NessieNotice(paySummary(run))
        scope.link("payments", scope.runPath + "?tab=payments")
      }
    }
    papers
  }

  @ViewBuilder private var papers: some View {
    let allowed = scope.book.access["canExportPapers"].yes && scope.home["canExportPapers"].yes
    if allowed && scope.finished {
      let path = "payroll/periods/" + run.id
      let name = "payroll-" + run.id
      FinanceDownload(session: scope.session, title: reportCopy("payrollForAccountant"), name: name + ".csv",
                      path: path + "/working-paper.csv", current: scope.current, saved: scope.refresh)
      FinanceDownload(session: scope.session, title: reportCopy("runZip"), name: name + ".zip",
                      path: path + "/working-papers", current: scope.current, saved: scope.refresh)
    } else if allowed || scope.finished {
      NessieNotice(reportCopy(allowed ? "payrollPending" : "payrollPermission")).nessiePageMargin()
    }
  }

  private var actions: some View {
    NessieSection {
      let step = scope.nextStep
      NessieNotice(payrollCopy("nextStep." + step))
      if step == "otherApprover" {
        NessieListRow(financeCopy("access.title"), accessory: .chevron) {
          scope.open(scope.session.settingsAddress("access"))
        }
        if run["canManageApprovalSettings"].yes {
          NessieNotice(payrollCopy("nextStep.futureSettings"))
          scope.link("nextStep.settings", scope.session.settingsAddress("payroll"))
        }
      }
      if let review {
        if scope.eligible == review && scope.runVersion == version {
          NessieNotice(payrollCopy(review == "approve" ? "confirmApprove" : "confirmFinish"))
          NessieButton(payrollCopy(review), variant: .primary) {
            guard scope.eligible == review, version == scope.runVersion else { return }
            scope.save(scope.target(review)) { _ in self.review = nil }
          }
        } else { NessieNotice(payrollCopy("changed")) }
        NessieButton(payrollCopy("cancel")) { self.review = nil }
      } else if let action = scope.eligible {
        NessieButton(payrollCopy(action), variant: .primary) {
          review = action
          version = scope.runVersion
        }
      }
      if scope.correctable { scope.link("correctRun", scope.runPath + "/correct") }
      // An import writes to the default business only.
      if scope.draft && scope.book.allows("entry") && scope.session.defaultBooks {
        scope.link("import", scope.runPath + "/import")
      }
    }
  }
}
