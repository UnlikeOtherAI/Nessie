import NessieUI
import SwiftUI

private func issuerFailure(_ error: Error) -> String {
  let denied = (error as? DraftStateError)?.state == "readDenied" || (error as? ChatFailure)?.status == 403
  return "financeNativeIssuer." + (denied ? "readDenied" : "unavailable")
}

struct FinanceIssuer: View {
  let session: FinanceSession
  @State private var version = 0

  private func load() async throws -> IssuerRead { try await IssuerRead.load(session) }

  var body: some View {
    FinanceScreen(refresh: { version += 1 }, content: {
      FinanceSettingsTabs(session: session, section: "issuer", current: { session.active })
      FinanceRead(session: session, failureKey: issuerFailure, load: load) { read, current, refresh in
        IssuerEditor(read: read, current: current, refresh: refresh).id(read.target)
        IssuerProposals(read: read, current: current, refresh: refresh)
      }.id(version)
    })
  }
}

private struct IssuerEditor: View {
  let read: IssuerRead
  let current: () -> Bool
  let refresh: () -> Void
  @StateObject private var journal = IssuerJournal()
  @EnvironmentObject private var files: FinanceFiles
  @State private var validate = false
  @State private var history = false
  private var session: FinanceSession { read.session }
  private var tab: String { files.issuerTab ?? session.route.params["tab"] ?? "identity" }
  private var series: Bool { tab == "series" }
  private var errors: Set<String> {
    series ? IssuerForm.seriesErrors(journal.state["series"]) : journal.model.errors
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if !read.books.entities.rows.isEmpty { entities }
      recovery
      if journal.stored {
        if read.conflict(journal.state) { conflict }
        if !read.different(journal.state) { editor }
        if !journal.state["history"].items.isEmpty { previous }
      } else if journal.status != "storage" { NessieSpinner(issuerCopy("loading")) }
    }.task { await journal.restore(read) }
  }

  private var entities: some View {
    let entity = read.entity
    let label = issuerCopy("entityBar.label")
    return NessieSection(issuerCopy("entityBar.title")) {
      NessieNotice(issuerCopy("entityBar.hint"))
      NessieFormField(label) {
        NessieSelect(label, selection: Binding(get: { entity.id }, set: { id in
          if current() {
            FinanceBusiness.choose(id, session)
            session.open(financePath("/admin/finance", ["section": "issuer", "entityId": id, "tab": tab]))
          }
        }), options: read.books.entities.rows.map { NessieOption($0.id, $0["name"].text) })
      }
      NessieListRow(businessCopy("actions.manage"), accessory: .chevron) {
        if current() { session.open(session.settingsAddress("entities")) }
      }
      if entity != .null, read.admin, read.reference == .null, journal.editable, !journal.pending,
        journal.model.text("legalName").isEmpty {
        NessieNotice(issuerCopy("entityBar.prefillHint", [
          "name": entity["name"].text, "country": issuerRegion(entity["countryCode"].text)
        ]))
        NessieButton(issuerCopy("entityBar.prefillAction")) {
          journal.change(read, fields: journal.model.prefill(entity, touched: journal.state["touched"]))
        }
      }
    }.disabled(journal.busy || journal.saving)
  }

  private var recovery: some View {
    NessieSection(issuerCopy("title")) {
      NessieNotice(issuerCopy("intro"))
      if !read.admin { NessieNotice(issuerCopy("viewOnly")) }
      if !journal.status.isEmpty { NessieNotice(issuerCopy("status." + journal.status)) }
      if journal.status == "storage" && journal.state != .null {
        NessieButton(issuerCopy("retryStorage")) { journal.persist(read) }.disabled(journal.saving)
      }
      if journal.pending, journal.attempt["receipt"] == .null {
        NessieNotice(issuerCopy("pendingHint"))
        if read.view {
          NessieButton(issuerCopy("check")) { run(.check) }.disabled(!journal.ready)
        }
        if read.admin, !read.different(journal.state), journal.status != "collision" {
          NessieButton(issuerCopy("retryExact")) { run(.retry) }.disabled(!journal.ready)
        }
      }
      if journal.canRebase(read) {
        NessieButton(issuerCopy("reviewLatest")) { journal.rebase(read, current: current) }
      }
      NessieButton(issuerCopy("refresh")) { refresh() }.disabled(journal.busy || journal.saving)
    }
  }

  private var conflict: some View {
    NessieSection(issuerCopy("changedTitle")) {
      NessieNotice(issuerCopy("changedHint"))
      let name = read.setup.issuer.atField("configuration.business.legalName").text
      NessieValueRow(issuerLabel("legalName"), value: name)
    }
  }

  private var previous: some View {
    NessieSection {
      NessieButton(issuerCopy("previousAttempts")) { history.toggle() }
      if history {
        ForEach(journal.state["history"].items.reversed(), id: \.self) { row in
          let issuer = row["operation"].text == "issuer.configure"
          let title = issuer ? "savedIssuer" : "savedSeries"
          let command = row["command"]
          let saved = issuer ? command.atField("configuration.business.legalName").text : command["prefix"].text
          let name = !issuer && saved.isEmpty ? issuerCopy("noPrefix") : saved
          let label = name.isEmpty ? issuerCopy(title) : issuerCopy(title) + " · " + name
          let result = row["receipt"] == .null ? "historyRefused" : "historyAccepted"
          NessieValueRow(label, value: issuerCopy(result))
        }
      }
    }
  }

  private var editor: some View {
    let tabs = ["identity", "tax", "appearance", "series"]
    let issues = validate ? errors : []
    return Group {
      NessieTabStrip(selection: Binding(get: { tab }, set: {
        if ($0 == "series") != series { validate = false }
        files.issuerTab = $0
      }), tabs: tabs.map { NessieTab($0, issuerCopy("tabs." + $0)) })
      switch tab {
      case "series": IssuerSeries(read: read, journal: journal, errors: issues)
      case "tax": IssuerTax(read: read, journal: journal, errors: issues)
      case "appearance": IssuerAppearance(read: read, journal: journal, errors: issues, current: current)
      default: IssuerIdentity(read: read, journal: journal, errors: issues)
      }
      if read.admin && (!series || read.reference != .null) { save(issues) }
    }
  }

  private func save(_ issues: Set<String>) -> some View {
    NessieSection {
      if !series { NessieNotice(issuerCopy("localHint")) }
      if !issues.isEmpty {
        NessieNotice(issuerCopy("status.invalid"))
        ForEach(issues.sorted(), id: \.self) { key in
          NessieButton(issuerCopy("showErrors") + " · " + issuerLabel(key)) {
            if series { return }
            let style = IssuerForm.payment + IssuerForm.notes + ["accentColor", "defaultDueDays"]
            files.issuerTab = style.contains(key) ? "appearance"
              : key.hasPrefix("vat") || key.hasPrefix("uk") ? "tax" : "identity"
          }
        }
      }
      NessieButton(issuerCopy(series ? "createSeries" : "save"), variant: .primary) {
        validate = true
        if errors.isEmpty { run(.submit) }
      }.disabled(!journal.ready || journal.pending || read.conflict(journal.state))
    }
  }

  private func run(_ mode: JournalMode) {
    journal.run(read, mode: mode, series: series, current: current, refresh: refresh)
  }
}
