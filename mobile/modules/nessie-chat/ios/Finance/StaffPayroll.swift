import NessieUI
import SwiftUI

let staffRoot = "/finance/live/payroll"
let peopleRoot = staffRoot + "/people"

func payrollFailure(_ error: Error) -> String {
  let failure = error as? ChatFailure
  switch failure?.code {
  case "FINANCE_PAYROLL_EXCLUSION_HAS_TIME": return "exclusionHasTime"
  case "FINANCE_PAYROLL_INCOMPLETE": return "incomplete"
  case "FINANCE_PAYROLL_MEMBER_LINKED": return "memberAlreadyLinked"
  default: break
  }
  switch failure?.status {
  case 401, 403: return "denied"
  case 409: return "changed"
  case 404: return "notFound"
  case 400, 422: return "invalid"
  default: return "unconfirmed"
  }
}

func payName(_ row: ChatValue) -> String {
  [row["payslipName"].text, row["employeeNumber"].text].filter { !$0.isEmpty }.joined(separator: " · ")
}

struct PayrollBook {
  let session: FinanceSession
  let access: ChatValue
  let home: ChatValue
  let detail: ChatValue
  var people: [ChatValue] { home["employees"].items }
  var employers: [ChatValue] { home["employers"].items }
  var visible: Bool { home != .null }

  func allows(_ command: String) -> Bool {
    [access, home].allSatisfy { $0["allowedCommands"].items.contains(.string(command)) }
  }

  static func load(_ session: FinanceSession, people: Bool) async throws -> Self {
    let denied = Self(session: session, access: .null, home: .null, detail: .null)
    let permission = people ? "peopleVisible" : "runsVisible"
    do {
      async let accessRead = session.scoped("payroll/access")
      async let homeRead: Result<ChatValue, Error> = {
        do { return .success(try await session.scoped("payroll")) }
        catch { return .failure(error) }
      }()
      async let detailRead: Result<ChatValue, Error> = {
        do { return .success(try await payrollDetail(session)) }
        catch { return .failure(error) }
      }()
      let access = try await accessRead
      guard access[permission].yes else { return denied }
      let home = try await homeRead.get()
      guard home[permission].yes else { return denied }
      guard case .array = home["allowedCommands"], case .array = home["actions"],
        home["filing"].text == "unsupported", ["unsupported", "recorded"].contains(home["payment"].text),
        ["employers", "employees", "periods"].allSatisfy({ key in
          guard case .array(let rows) = home[key] else { return false }
          return Set(rows.map(\.id)).count == rows.count && rows.allSatisfy { UUID(uuidString: $0.id) != nil }
        }), home["employees"].items.allSatisfy({ person in
          !person["employeeNumber"].text.isEmpty && person["terms"].items.allSatisfy { UUID(uuidString: $0.id) != nil }
        }) else { throw URLError(.cannotParseResponse) }
      guard home["periods"].items.allSatisfy(validPayPeriod) else { throw URLError(.cannotParseResponse) }
      let detail = try await detailRead.get()
      return Self(session: session, access: access, home: home, detail: detail)
    } catch let failure as ChatFailure where failure.status == 403 { return denied }
  }
}

struct PayrollScope {
  let book: PayrollBook
  let current: () -> Bool
  let refresh: () -> Void
  let send: ([[String: Any]], @escaping () -> Bool, @escaping (String) -> Void) -> Void
  var session: FinanceSession { book.session }
  var home: ChatValue { book.home }

  func open(_ address: String) {
    if current() { session.open(address) }
  }

  func link(_ key: String, _ address: String) -> some View {
    NessieListRow(payrollCopy(key), accessory: .chevron) { open(address) }
  }

  func save(_ command: [String: Any], onSuccess: @escaping (String) -> Void = { _ in }) {
    save(command, checking: { true }, onSuccess: onSuccess)
  }

  func save(_ command: [String: Any], checking valid: @escaping () -> Bool,
            onSuccess: @escaping (String) -> Void = { _ in }) {
    saveAll([command], checking: valid, onSuccess: onSuccess)
  }

  func saveAll(_ commands: [[String: Any]], checking valid: @escaping () -> Bool,
               onSuccess: @escaping (String) -> Void = { _ in }) {
    guard current(), valid(), !commands.isEmpty, commands.allSatisfy({
      guard let action = $0["action"] as? String else { return false }
      return book.allows(action)
    }) else { return }
    send(commands, { current() && valid() }, onSuccess)
  }
}

struct StaffPayroll: View {
  let session: FinanceSession
  @State private var version = 0
  @State private var busy = false
  @State private var message = ""
  private var people: Bool { session.route.path.hasPrefix(peopleRoot) }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await MainActor.run { if !busy { version += 1 } } }, content: {
      if busy { NessieSpinner(financeCopy("cash.loading")) }
      if !message.isEmpty { NessieNotice(message).nessiePageMargin() }
      FinanceRead(session: session, failureKey: failure, load: load) { book, current, refresh in
        let scope = PayrollScope(book: book, current: current, refresh: refresh) { commands, valid, done in
          submit(commands, current: valid, refresh: refresh, done: done)
        }
        if !book.visible {
          NessieSection {
            NessieNotice(payrollCopy(people ? "deniedPeople" : "deniedRuns"))
            NessieListRow(financeCopy("access.title"), accessory: .chevron) {
              scope.open(session.settingsAddress("access"))
            }
            NessieButton(payrollCopy("retry")) { refresh() }
          }
        } else {
          PayrollDestination(scope: scope)
        }
      }.id(version).disabled(busy)
    })
  }

  private func load() async throws -> PayrollBook { try await PayrollBook.load(session, people: people) }
  private func failure(_ error: Error) -> String {
    payrollFailure(error) == "notFound" ? "financePayroll.notFound" : "financePayroll.unavailable"
  }

  private func submit(_ commands: [[String: Any]], current: @escaping () -> Bool,
                      refresh: @escaping () -> Void, done: @escaping (String) -> Void) {
    guard current(), !busy else { return }
    busy = true
    message = ""
    Task {
      defer { busy = false }
      do {
        var result = ""
        for command in commands {
          result = try await session.submit("payroll/commands", command: command, current: current) {
            UUID(uuidString: $0.id) != nil
          }.id
        }
        guard current() else { refresh(); return }
        message = financeCopy("drafts.states.saved")
        done(result)
        refresh()
      } catch {
        guard current() else { refresh(); return }
        let code = payrollFailure(error)
        message = payrollCopy(code)
        if commands.count > 1 || ["changed", "notFound", "denied"].contains(code) { refresh() }
      }
    }
  }
}

func payField(_ key: String, _ value: Binding<String>, required: Bool = true) -> some View {
  let label = payrollCopy(key)
  return NessieFormField(label, isRequired: required) { NessieTextField(label, text: value) }
}

func paySelect(_ key: String, _ value: Binding<String>, _ options: [NessieOption<String>],
               required: Bool = true) -> some View {
  let label = payrollCopy(key)
  return NessieFormField(label, isRequired: required) {
    NessieSelect(label, selection: value, options: options)
  }
}

struct PayrollEmployer: View {
  let scope: PayrollScope
  @Binding var selected: String

  var body: some View {
    let rows = scope.book.employers
    if rows.isEmpty {
      NessieNotice(payrollCopy("employerHelp"))
      scope.link("employerRequired", scope.session.settingsAddress("employers"))
    } else if rows.count == 1 {
      NessieValueRow(payrollCopy("employer"), value: rows[0]["legalName"].text)
    } else {
      let options = rows.map { NessieOption($0.id, $0["legalName"].text) }
      paySelect("employer", $selected, [NessieOption("", payrollCopy("choose"))] + options)
    }
  }
}
