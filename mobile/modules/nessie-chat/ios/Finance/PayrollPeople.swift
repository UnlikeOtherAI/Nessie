import NessieUI
import SwiftUI

struct PayrollPeople: View {
  @Environment(\.financeLeave) private var leave
  let scope: PayrollScope
  @State private var search = ""
  @State private var showing = false
  @State private var actions = false
  private var route: FinanceRoute { scope.session.route }
  private var rows: [ChatValue] {
    let term = search.trimmingCharacters(in: .whitespacesAndNewlines)
    return scope.book.people.filter { term.isEmpty || payName($0).localizedCaseInsensitiveContains(term) }
  }

  var body: some View {
    if route.path.hasSuffix("/new") {
      if scope.book.allows("employee") {
        PayrollAddPerson(scope: scope)
      } else { NessieNotice(payrollCopy("denied")) }
    } else if let id = route.recordID {
      if let person = scope.book.people.first(where: { $0.id == id }) {
        detail(person)
      } else { NessieEmptyState(payrollCopy("notFound")) }
    } else {
      if scope.book.allows("employee") {
        NessieSection {
          NessieDisclosure(financeCopy("common.header.moreActions"), isExpanded: $actions) {
            scope.link("addPerson", peopleRoot + "/new")
            // An import writes to the default business only.
            if scope.session.defaultBooks { scope.link("importPeople", peopleRoot + "/import") }
          }
        }
      }
      PayrollInbox(scope: scope, person: nil)
      directory
    }
  }

  private var directory: some View {
    let people = rows
    let multiple = Set(people.map { $0["employerId"].text }).count > 1
    return NessieSection(payrollCopy("people")) {
      NessieDisclosure(payrollCopy("searchNumber"), detail: search, isExpanded: $showing) {
        payField("searchNumber", $search, required: false)
        if !search.isEmpty { NessieButton(financeCopy("operations.audit.clearFilters")) { search = "" } }
      }
      if people.isEmpty { NessieEmptyState(payrollCopy(search.isEmpty ? "noPeople" : "noMatches")) }
      ForEach(people, id: \.id) { person in
        let active = person["terms"].items.first { !$0["superseded"].yes }
        let job = active?["jobTitle"].text ?? payrollCopy("needsDetails")
        let employer = scope.book.employers.first { $0.id == person["employerId"].text }
        let company = multiple ? employer?["legalName"].text : nil
        NessieListRow(payName(person), subtitle: [job, company].compactMap { $0 }.joined(separator: " · "),
                      accessory: .chevron) {
          scope.open(peopleRoot + "/" + person.id)
        }
      }
    }
  }

  @ViewBuilder private func detail(_ person: ChatValue) -> some View {
    let tab = route.params["tab"] ?? "contract"
    let path = peopleRoot + "/" + person.id
    NessieSection(payName(person)) { scope.link("people", peopleRoot) }
    PayrollInbox(scope: scope, person: person.id)
    NessieTabStrip(selection: Binding(get: { tab }, set: {
      let next = $0
      let move = { if next != tab { scope.open(financePath(path, ["tab": next])) } }
      if let leave { leave.go(move) } else { move() }
    }), tabs: ["contract", "tax"].map { NessieTab($0, payrollCopy($0)) })
    if tab == "tax" {
      PayrollFacts(scope: scope, person: person)
    } else {
      PayrollIdentity(scope: scope, person: person, member: false).id(person["payslipName"])
      PayrollIdentity(scope: scope, person: person, member: true).id(person["uoaSubject"])
      PayrollTimeDoorway(scope: scope, person: person.id)
      PayrollTerms(scope: scope, person: person)
    }
  }
}

private struct PayrollAddPerson: View {
  let scope: PayrollScope
  @State private var selected = ""
  @State private var number = ""
  @State private var name = ""
  @State private var member = ""

  var body: some View {
    let rows = scope.book.employers
    let employer = rows.count == 1 ? rows[0].id : selected
    NessieSection(payrollCopy("addPerson")) {
      PayrollEmployer(scope: scope, selected: $selected)
      if !rows.isEmpty {
        payField("payNumber", $number)
        payField("payslipName", $name)
        PayrollMember(scope: scope, selection: $member, picking: true)
        NessieButton(payrollCopy("addPerson"), variant: .primary) {
          var command = [
            "action": "employee", "employerId": employer, "employeeNumber": number.trimmingCharacters(in: .whitespaces),
            "payslipName": name.trimmingCharacters(in: .whitespaces)
          ]
          if !member.isEmpty { command["uoaSubject"] = member }
          scope.save(command) { scope.open(peopleRoot + "/" + $0) }
        }.disabled(!rows.contains { $0.id == employer } || !validSetupText(number, limit: 64) || !validSetupText(name))
      }
      scope.link("people", peopleRoot)
    }.financeUnsaved(!number.isEmpty || !name.isEmpty || !member.isEmpty)
  }
}

private struct PayrollIdentity: View {
  let scope: PayrollScope
  let person: ChatValue
  let member: Bool
  @State private var editing = false
  @State private var input = ""
  @State private var reason = ""
  private var key: String { member ? "uoaSubject" : "payslipName" }
  private var action: String { member ? "member" : "payslipName" }
  private var original: String { person[key].text }
  private var value: String { member ? input : input.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    let title = payrollCopy(member ? "linkedMember" : "payslipName")
    NessieSection(title) {
      if editing, scope.book.allows(action) {
        if member {
          PayrollMember(scope: scope, selection: $input, picking: true)
        } else { payField("payslipName", $input) }
        if !original.isEmpty { payField("changeReason", $reason) }
        NessieNotice(payrollCopy(member ? "memberSlipAccess" : "payslipNameHelp"))
        NessieButton(payrollCopy("saveDetails"), variant: .primary) { save() }
          .disabled(value == original || !validSetupText(value, required: !member)
                    || (!original.isEmpty && !validSetupText(reason, limit: 250)))
        NessieButton(payrollCopy("cancel")) { editing = false }
          .financeUnsaved(input != original || !reason.isEmpty)
      } else {
        if member, !original.isEmpty {
          PayrollMember(scope: scope, selection: .constant(original), picking: false)
        } else {
          let missing = payrollCopy(member ? "noLinkedMember" : "nameMissing")
          NessieValueRow(title, value: original.isEmpty ? missing : original)
        }
        if scope.book.allows(action) {
          NessieButton(payrollCopy(member ? "changeMember" : "editPayslipName")) {
            input = original
            reason = ""
            editing = true
          }
        }
      }
    }
  }

  private func save() {
    var command: [String: Any] = ["action": action, "employeeId": person.id]
    command[member ? "expectedSubject" : "expectedName"] = person[key].documentJSON
    command[key] = value.isEmpty ? NSNull() : value as Any
    if !original.isEmpty { command["reason"] = reason.trimmingCharacters(in: .whitespacesAndNewlines) }
    scope.save(command) { _ in editing = false }
  }
}

struct PayrollMember: View {
  let scope: PayrollScope
  @Binding var selection: String
  let picking: Bool
  @State private var search = ""

  var body: some View {
    FinanceRead(session: scope.session, failureKey: failure, load: roster) { people, current, _ in
      let name = people.first { $0["uoaSub"].text == selection }.map(label)
      if !selection.isEmpty {
        NessieValueRow(payrollCopy("linkedMember"), value: name ?? payrollCopy("unknown"))
      }
      if picking {
        payField("findMember", $search, required: false)
        let filtered = people.filter { search.isEmpty || label($0).localizedCaseInsensitiveContains(search)
          || $0["email"].text.localizedCaseInsensitiveContains(search) }
        let options = filtered.map { NessieOption($0["uoaSub"].text, label($0)) }
        let empty = NessieOption("", payrollCopy("noLinkedMember"))
        paySelect("member", Binding(get: { selection }, set: { id in
          if current() && scope.current() { selection = id; search = "" }
        }), [empty] + options, required: false)
        if !selection.isEmpty { NessieButton(payrollCopy("unlinkMember")) { selection = "" } }
      }
    }
  }

  private func label(_ row: ChatValue) -> String {
    row["displayName"].text.isEmpty ? row["email"].text : row["displayName"].text
  }

  private func failure(_ error: Error) -> String { "financePayroll.membersUnavailable" }

  private func roster() async throws -> [ChatValue] {
    var result = [ChatValue]()
    var cursors = Set<String>()
    var cursor = ""
    for _ in 0..<50 {
      let path = financePath("/api/v1/identity/team/members", ["status": "ACTIVE", "limit": "100", "cursor": cursor])
      let response = try await scope.session.api.page(path)
      guard scope.current(), case .array(let members) = response["data"]["items"] else { throw URLError(.badURL) }
      result += members.filter { !$0["uoaSub"].text.isEmpty && !label($0).isEmpty }
      if !response["meta"]["hasMore"].yes { return result }
      cursor = response["meta"]["nextCursor"].text
      guard !cursor.isEmpty, cursors.insert(cursor).inserted else { break }
    }
    throw URLError(.cannotParseResponse)
  }
}
