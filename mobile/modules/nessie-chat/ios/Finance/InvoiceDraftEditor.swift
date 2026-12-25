import NessieUI
import SwiftUI

struct InvoiceDraftEditor: View {
  let session: FinanceSession
  let id: String

  var body: some View {
    let load = { try await DraftSnapshot.read(session, id: id) }
    FinanceRead(session: session, load: load) { snapshot, valid, refresh in
      FinanceScreen(refresh: { refresh() }, content: {
        if !snapshot.state.isEmpty {
          DraftProblem(state: snapshot.state, retry: refresh)
        } else {
          DraftEditor(snapshot: snapshot, current: valid, refresh: refresh).id(snapshot.workspace.books.entities.id)
        }
      })
    }
  }
}

private struct DraftEditor: View {
  let snapshot: DraftSnapshot
  let current: () -> Bool
  let refresh: () -> Void
  @State private var buffer: DraftBuffer
  @State private var accepted: ChatValue
  @State private var tab: String
  @State private var picking = ""
  @State private var state = ""
  @State private var busy = false
  @State private var deleting = false
  @State private var showingPrevious = false
  @State private var writing: Task<Void, Never>?
  @State private var visible = false

  init(snapshot: DraftSnapshot, current: @escaping () -> Bool, refresh: @escaping () -> Void) {
    self.snapshot = snapshot
    self.current = current
    self.refresh = refresh
    _tab = State(initialValue: snapshot.workspace.session.route.params["tab"] ?? "parties")
    _buffer = State(initialValue: snapshot.initial)
    _accepted = State(initialValue: snapshot.record)
  }

  private var workspace: DraftWorkspace { snapshot.workspace }
  private var session: FinanceSession { workspace.session }
  private var pending: Bool { buffer.attempt != .null }
  private var changed: Bool { buffer.content.normalized != accepted["content"] }
  private var permitted: Bool { workspace.actions[buffer.revision == 0 ? "create" : "edit"].yes }
  private var editable: Bool { permitted && state != "conflict" && state != "gone" }
  private var issues: [String: String] { buffer.content.issues() }
  private var active: Bool { visible && current() }
  private var status: String {
    if busy { return "saving" }
    if !state.isEmpty { return state }
    if pending { return "unknown" }
    if !changed { return "saved" }
    return buffer.content.raw["billTo"] == .null || issues.isEmpty ? "local" : "invalid"
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if state == "gone" {
        NessieNotice(draftCopy("states.gone"))
      } else if !picking.isEmpty && editable {
        picker
      } else {
        controls
        if deleting { confirm } else { form }
      }
      NessieButton(draftCopy("backToDrafts")) {
        if current() { session.open(workspace.books.entities.path(DraftAddress.root)) }
      }.nessiePageMargin()
    }
    .disabled(busy)
    .onAppear {
      visible = true
      compare(snapshot.record)
      if pending { perform(.check) }
    }
    .onDisappear { visible = false }
    .onChange(of: snapshot.record) { _, record in compare(record) }
    .onChange(of: buffer) { _, value in keep(value) }
    .task(id: buffer) {
      try? await Task.sleep(for: .milliseconds(1500))
      if !Task.isCancelled && active && !busy && !pending && state.isEmpty && editable && changed
        && issues.isEmpty && !deleting && picking.isEmpty { perform(.save) }
    }
  }

  @ViewBuilder private var controls: some View {
    NessieSection {
      NessieNotice(draftCopy(permitted ? "intro" : "readOnlyIntro"))
      if !permitted { NessieNotice(draftCopy("viewOnly")) }
      NessieNotice(draftCopy("states." + status), tone: status == "saved" ? .success : .neutral)
      if state == "storage" {
        NessieButton(draftCopy("retryStorage")) { keep(buffer, retry: true) }
      } else if pending && state != "conflict" {
        NessieButton(draftCopy("check")) { perform(.check) }
        if state == "retry" {
          let action = buffer.attempt["content"] == .null ? "revoke" : buffer.revision == 0 ? "create" : "edit"
          if workspace.actions[action].yes {
            NessieButton(draftCopy("retryExact")) { perform(.retry) }
          } else { NessieNotice(draftCopy("states.writeDenied")) }
        }
      } else if state == "conflict" {
        conflict
      } else if !state.isEmpty && state != "invalid" {
        NessieButton(draftCopy("retry"), action: refresh)
      }
      if editable, let first = issues.keys.sorted().first, buffer.content.raw["billTo"] != .null {
        NessieButton(draftCopy("firstError")) {
          tab = first.hasPrefix("lines.") ? "lines"
            : DraftContent.document.contains(first) || first.hasPrefix("issuerIntent.") ? "document" : "parties"
        }
      }
      if !pending && buffer.revision > 0 && workspace.actions["revoke"].yes && state != "conflict" && !deleting {
        NessieButton(draftCopy("delete"), destructive: true) { deleting = true }
      }
    }
    if !buffer.previous.isEmpty {
      NessieDisclosure(draftCopy("previousWords"), isExpanded: $showingPrevious) {
        NessieNotice(draftCopy("previousHint"))
        ForEach(buffer.previous.indices, id: \.self) { index in
          DraftPrevious(content: buffer.previous[index])
        }
      }.nessiePageMargin()
    }
  }

  @ViewBuilder private var conflict: some View {
    if accepted["revision"].count > buffer.revision {
      let name = accepted["content"]["billTo"]["commercial"]["legalName"]["value"].text
      NessieValueRow(draftCopy("currentSaved"), value: name.isEmpty ? draftCopy("unnamed") : name)
      let preview = accepted["preview"]
      if preview != .null {
        NessieValueRow(draftCopy("grossAmount"), value: financeAmount(preview, amount: preview["grossAmount"].text))
      }
      NessieNotice(draftCopy("mergeHint"))
      NessieButton(draftCopy("continueCurrent")) {
        var next = buffer
        next.useCurrent(accepted)
        guard next.previous.count <= 100 else { state = "storage"; return }
        busy = true
        Task {
          defer { busy = false }
          do {
            try await workspace.persist(next)
            buffer = next
            state = ""
          } catch { state = "storage" }
        }
      }
    } else {
      NessieButton(draftCopy("retry"), action: refresh)
    }
  }

  private var confirm: some View {
    NessieSection(draftCopy("deleteTitle")) {
      NessieNotice(draftCopy("deleteBody"), tone: .warning)
      NessieButton(draftCopy("delete"), destructive: true) { deleting = false; perform(.delete) }
      NessieButton(draftCopy("cancel")) { deleting = false }
    }
  }

  @ViewBuilder private var form: some View {
    let tabs = ["parties", "document", "lines", "files"]
    NessieTabStrip(selection: $tab, tabs: tabs.map { NessieTab($0, draftCopy($0)) })
    if tab == "files" && buffer.content.raw["billTo"] != .null {
      DraftFiles(workspace: workspace, buffer: $buffer, record: accepted, editable: editable, current: current)
    } else {
      DraftFields(session: session, buffer: $buffer, tab: tab, editable: editable, current: current,
                  pick: choose, issues: issues)
    }
    if buffer.revision > 0 && !pending && !changed && !busy && state != "conflict" && !workspace.books.ledger.isEmpty {
      let source = CommercialSource(session: session, books: workspace.books, record: accepted, credit: false)
      CommercialDoorway(source: source, current: current, refresh: refresh).id(buffer.revision)
    }
    let preview = accepted["preview"]
    if tab == "lines", preview != .null {
      NessieSection(draftCopy("acceptedPreview")) {
        NessieNotice(draftCopy("previewHint"))
        ForEach(["netAmount", "taxAmount", "grossAmount"], id: \.self) { key in
          NessieValueRow(draftCopy(key), value: financeAmount(preview, amount: preview[key].text))
        }
      }
    }
  }

  @ViewBuilder private var picker: some View {
    NessieButton(draftCopy("cancel")) { picking = "" }.nessiePageMargin()
    FinanceCustomers(session: session, allowCreation: true, personOnly: picking == "deliveryContact", choose: { row in
      guard active, editable, !picking.isEmpty else { return }
      buffer.content.select(picking, role: row.data["role"].text, reference: row.data["reference"])
      if picking == "billTo" { buffer.suggestion = .null }
      picking = ""
    })
  }

  private func choose(_ slot: String) {
    guard active, !busy else { return }
    busy = true
    Task {
      defer { busy = false }
      do {
        try await workspace.persist(buffer)
        if active { picking = slot }
      } catch { state = "storage" }
    }
  }

  private func compare(_ record: ChatValue) {
    guard !busy, record != .null, record["revision"].count >= accepted["revision"].count else { return }
    accepted = record
    if !pending && record["revision"].count != buffer.revision { state = "conflict" }
  }

  private func keep(_ value: DraftBuffer, retry: Bool = false) {
    guard !busy, current(), state != "gone" else { return }
    writing?.cancel()
    if !pending && !["storage", "conflict"].contains(state) { state = "" }
    writing = Task {
      do {
        try await workspace.persist(value)
        if !Task.isCancelled && retry && active {
          state = ""
          compare(accepted)
          if pending { perform(.check) } else if editable && changed && issues.isEmpty { perform(.save) }
        }
      } catch { if !Task.isCancelled && active { state = "storage" } }
    }
  }

  private enum Operation { case check, retry, delete, save }

  private func perform(_ operation: Operation) {
    guard active, !busy, state != "gone", state != "conflict" else { return }
    if !pending {
      guard operation == .save || operation == .delete else { return }
      guard operation == .delete ? workspace.actions["revoke"].yes : editable && issues.isEmpty else { return }
      buffer.attempt = buffer.request(id: workspace.id, delete: operation == .delete)
    }
    writing?.cancel()
    busy = true
    Task {
      defer { busy = false }
      do {
        if operation != .check { try await workspace.persist(buffer) }
        let result = try await workspace.perform(buffer, checkOnly: operation == .check, current: { active })
        guard active else { return }
        try await settle(result)
      } catch {
        guard active else { return }
        state = DraftStateError.key(error)
        if state == "conflict", let latest = try? await workspace.read(), active { accepted = latest }
      }
    }
  }

  @MainActor private func settle(_ result: ChatValue) async throws {
    if result == .null {
      try await workspace.persist(nil)
      state = "gone"
      return
    }
    accepted = result
    guard result["revision"].count == buffer.revision + 1 else { state = "conflict"; return }
    var next = buffer
    if buffer.content.normalized == buffer.attempt["content"] { next.content = DraftContent(raw: result["content"]) }
    next.revision = result["revision"].count
    next.attempt = .null
    try await workspace.persist(next)
    buffer = next
    state = ""
  }
}

private struct DraftPrevious: View {
  let content: ChatValue
  var body: some View {
    ForEach(paths, id: \.self) { row($0) }
    ForEach(content["lines"].items.indices, id: \.self) { index in
      NessieNotice(draftCopy("line", ["number": String(index + 1)]))
      ForEach(DraftContent.lineFields, id: \.self) { row("lines.\(index)." + $0) }
      tax(content.atField("lines.\(index).tax")["value"])
    }
  }

  @ViewBuilder private func row(_ path: String) -> some View {
    let field = String(path.split(separator: ".").last ?? "")
    let name = field == "0" ? "line1" : field == "1" ? "line2" : field
    let value = content.atField(path)["value"].text
    if !value.isEmpty { NessieValueRow(draftCopy("fields." + name), value: value) }
  }

  @ViewBuilder private func tax(_ value: ChatValue) -> some View {
    let mode = value["mode"].text
    let rates = value["components"].items
    if !mode.isEmpty { NessieValueRow(draftCopy("fields.tax"), value: draftCopy("tax." + mode)) }
    ForEach(rates.indices, id: \.self) { index in
      let rate = rates[index]["ratePercent"].text
      if !rate.isEmpty { NessieValueRow(draftCopy("fields.rate", ["number": String(index + 1)]), value: rate) }
    }
  }

  private var paths: [String] {
    var paths = DraftContent.document + ["deliveryContact.name", "deliveryContact.email", "deliveryContact.phone"]
    for owner in DraftContent.addresses {
      paths += DraftContent.commercial.map { owner + "." + $0 }
      paths += DraftContent.address.map { owner + ".address." + $0 }
    }
    return paths
  }
}
