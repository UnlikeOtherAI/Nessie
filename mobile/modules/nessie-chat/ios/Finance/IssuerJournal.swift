import SwiftUI

struct IssuerRead {
  let session: FinanceSession
  let books: FinanceBooks
  let setup: InvoiceSetup
  var entity: ChatValue { books.entities.rows.first { $0.id == books.entities.id } ?? .null }
  var admin: Bool { books.allows("issuer", "admin") }
  var view: Bool { books.allows("issuer") }
  var reference: ChatValue { setup.issuer["configuration"]["reference"] }
  var target: String { books.entities.id ?? "default" }
  var journal: FinanceJournal {
    FinanceJournal(session: session, ledger: books.ledger, target: target, action: "issuer.setup",
                   sharedActions: ["issuer.configure": "configuration.reference.issuerId", "series.create": "seriesId"],
                   ledgerField: "ledgerId")
  }

  static func load(_ session: FinanceSession) async throws -> Self {
    let books = try await FinanceBooks.read(session)
    guard books.context != .null else { throw DraftStateError("unavailable") }
    guard books.allows("issuer") || (books.ledger.isEmpty && books.allows("issuer", "admin"))
    else { throw DraftStateError("readDenied") }
    let setup = books.ledger.isEmpty ? InvoiceSetup(issuer: .null, series: [])
      : try await InvoiceSetup.read(session, books: books)
    let ref = setup.issuer["configuration"]["reference"]
    guard setup.issuer == .null || ref["configurationVersion"].count >= 1,
      setup.series.allSatisfy({ $0["issuerId"] == ref["issuerId"] }) else { throw DraftStateError("unavailable") }
    return Self(session: session, books: books, setup: setup)
  }

  func initial() -> ChatValue {
    let ledger = books.ledger.isEmpty ? UUID().uuidString.lowercased() : books.ledger
    let ref = reference == .null ? ChatValue.object([
      "organizationId": .string(session.api.organizationID), "teamId": .string(session.api.teamID),
      "issuerId": .string(UUID().uuidString.lowercased())
    ]) : reference
    return .object(["ledgerId": .string(ledger), "reference": ref, "base": setup.issuer,
                    "form": IssuerForm.fields(setup.issuer), "touched": .array([])])
  }

  func different(_ state: ChatValue) -> Bool {
    (!books.ledger.isEmpty && state["ledgerId"].text != books.ledger)
      || (reference != .null && state["reference"]["issuerId"] != reference["issuerId"])
  }

  func conflict(_ state: ChatValue) -> Bool {
    different(state) || state.atField("base.configuration.reference") != reference
  }

  func confirmed(_ attempt: ChatValue) -> Bool {
    let command = attempt["command"]
    guard attempt["receipt"] != .null, books.ledger == command["ledgerId"].text else { return false }
    if attempt["operation"].text == "series.create" {
      return setup.series.contains { $0.id == command["seriesId"].text }
    }
    let expected = command.atField("configuration.reference")
    return reference["issuerId"] == expected["issuerId"]
      && reference["configurationVersion"].count >= expected["configurationVersion"].count
  }

  func rejection(_ attempt: ChatValue) async throws -> ChatValue {
    let command = attempt["command"]
    let path = books.entities.path("/api/v1/finance/native/issuer/reconcile")
    let value = try await session.api.get(path, "POST", command.documentFields.mapValues(\.documentJSON))
    let original = value["original"]
    let latest = value["canonical"]
    guard value["status"].text == "namespace_rejected", original["key"] == command["key"],
      original["ledgerId"] == command["ledgerId"], original["inputHash"] == attempt["hash"],
      latest["ledgerId"].text == books.ledger, latest["issuerId"] == reference["issuerId"],
      latest["configurationVersion"] == reference["configurationVersion"] else { throw DraftStateError("mismatch") }
    return value
  }
}

@MainActor
final class IssuerJournal: ObservableObject {
  @Published private(set) var state = ChatValue.null
  @Published private(set) var busy = false
  @Published private(set) var saving = false
  @Published private(set) var status = ""
  @Published private(set) var absent = false
  private var durable = ChatValue.null
  private var writer: Task<Void, Never>?
  var form: ChatValue { state["form"] }
  var attempt: ChatValue { state["attempt"] }
  var pending: Bool { attempt != .null }
  var stored: Bool { status != "storage" && state != .null }
  var editable: Bool { stored && !busy }
  var ready: Bool { editable && !saving }
  var model: IssuerForm { IssuerForm(base: state["base"], form: form) }

  func restore(_ read: IssuerRead) async {
    guard state == .null, !busy else { return }
    busy = true
    defer { busy = false }
    do {
      let saved = try await read.journal.read()
      guard !Task.isCancelled, read.session.active else { return }
      durable = saved
      if saved == .null { state = read.initial(); return }
      guard FinanceTeamRead(session: read.session).selected(saved["reference"]),
        UUID(uuidString: saved["reference"]["issuerId"].text) != nil, case .object = saved["form"]
      else { throw DraftStateError("storage") }
      state = saved
      if read.confirmed(attempt) {
        try await retire(read, recorded: true)
      } else if attempt["receipt"] != .null {
        status = "accepted"
      } else if pending {
        status = attempt["refusal"].text
      } else if read.conflict(state) && state["touched"].items.isEmpty {
        try await retire(read, recorded: false)
      }
    } catch { status = "storage" }
  }

  func change(_ read: IssuerRead, fields: [String: ChatValue], series: Bool = false) {
    guard read.admin, editable, read.session.active else { return }
    var next = state
    var keys = Set(state["touched"].items.map(\.text))
    for (key, value) in fields {
      next = next.settingField((series ? "series." : "form.") + key, value)
      if !series { keys.insert(key) }
    }
    state = next.settingField("touched", .array(keys.sorted().map(ChatValue.string)))
    if !pending { status = "local" }
    persist(read)
  }

  func persist(_ read: IssuerRead) {
    guard !saving, state != .null else { return }
    saving = true
    writer = Task {
      defer { saving = false; writer = nil }
      do {
        repeat {
          let value = state
          durable = try await read.journal.save(value, replacing: durable)
          if state == value { break }
        } while read.session.active
        if status == "storage" { status = "local" }
      } catch { status = "storage" }
    }
  }

  func canRebase(_ read: IssuerRead) -> Bool {
    guard ready, read.view, read.admin, attempt["receipt"] == .null else { return false }
    if !pending { return read.conflict(state) }
    if read.different(state) { return attempt["operation"].text == "issuer.configure" && read.reference != .null }
    return absent && ["conflict", "invalid"].contains(attempt["refusal"].text)
  }

  func rebase(_ read: IssuerRead, current: @escaping () -> Bool) {
    guard current(), canRebase(read) else { return }
    busy = true
    Task {
      defer { busy = false }
      do {
        let proof = pending && read.different(state) ? try await read.rejection(attempt) : .null
        guard current() else { return }
        try await retire(read, recorded: false, rejection: proof)
      } catch { status = "unavailable" }
    }
  }

  private func retire(_ read: IssuerRead, recorded: Bool, rejection: ChatValue = .null) async throws {
    var updated = read.initial()
    var history = state["history"].items
    if pending { history.append(attempt.settingField("rejection", rejection)) }
    let config = attempt["operation"].text == "issuer.configure"
    let keys = state["touched"].items.filter { key in
      !recorded || !config || form[key.text] != attempt["review"]["form"][key.text]
    }
    for key in keys { updated = updated.settingField("form." + key.text, form[key.text]) }
    if !recorded || config || state["series"] != attempt["review"]["series"] {
      updated = updated.settingField("series", state["series"])
    }
    updated = updated.settingField("touched", .array(keys)).settingField("history", .array(Array(history.suffix(100))))
    durable = try await read.journal.save(updated, replacing: durable)
    state = durable
    absent = false
    status = recorded ? "saved" : "review"
  }

  func run(_ read: IssuerRead, mode: JournalMode, series: Bool,
           current: @escaping () -> Bool, refresh: @escaping () -> Void) {
    guard current(), ready, mode == .check ? read.view : read.admin else { return }
    guard mode != .submit || (!pending && !read.conflict(state)) else { return }
    busy = true
    status = "working"
    Task {
      defer { busy = false }
      do {
        if mode == .submit { try await stage(read, series: series) }
        let configure = attempt["operation"].text == "issuer.configure"
        let endpoint = read.books.entities.path(configure ? "issuer" : "series")
        guard current(), !read.different(state) || mode == .check else { status = "conflict"; return }
        durable = try await read.journal.finish(durable, endpoint: endpoint, method: configure ? "PUT" : "POST",
                                                mode: mode, current: current)
        state = durable
        status = "accepted"
        if current() { refresh() }
      } catch { await failed(error, read: read) }
    }
  }

  private func stage(_ read: IssuerRead, series: Bool) async throws {
    let key = UUID().uuidString.lowercased()
    let command = series ? IssuerForm.series(state, key: key) : try model.command(state, key: key)
    let snapshot = ChatValue.object(["form": form, "series": state["series"]])
    do {
      durable = try await read.journal.save(state, replacing: durable)
      durable = try await read.journal.stage(command, review: snapshot, previous: durable,
                                             name: series ? "series.create" : "issuer.configure")
      state = durable
      absent = false
    } catch { throw DraftStateError("storage") }
  }

  private func failed(_ error: Error, read: IssuerRead) async {
    if let failure = error as? DraftStateError {
      if failure.state == "retryReady" {
        absent = true
        status = attempt["refusal"].text.isEmpty ? "retry" : attempt["refusal"].text
      } else { status = failure.state == "storage" ? "storage" : "unavailable" }
      return
    }
    guard let failure = error as? ChatFailure else { status = pending ? "unavailable" : "invalid"; return }
    if failure.code == "FINANCE_NATIVE_OPERATION_COLLISION" { status = "collision"; return }
    if failure.status == 401 || failure.status == 403 { status = "denied"; return }
    let conflicts = ["FINANCE_NATIVE_STALE_ISSUER", "FINANCE_NATIVE_SERIES_CONFLICT",
                     "FINANCE_NATIVE_SETUP_NAMESPACE_CONFLICT", "FINANCE_NATIVE_ISSUER_MISMATCH"]
    status = conflicts.contains(failure.code) ? "conflict"
      : [400, 422].contains(failure.status) ? "invalid" : "unavailable"
    if pending && ["invalid", "conflict"].contains(status) {
      state = state.settingField("attempt.refusal", .string(status))
      persist(read)
    }
  }
}
