import NessieUI
import SwiftUI

/// Edits an app's catalogue entry, has it checked, then applies it.
struct AppCurationSheet: View {
  let session: AdminSession
  let appID: String
  let name: String
  let onClose: () -> Void

  @State private var record = ChatValue.null
  @State private var form: AppCurationForm?
  @State private var saved: AppCurationForm?
  @State private var failure: String?
  @State private var denied = false
  @State private var conflict = false
  @State private var busy = false
  @State private var more = false
  @State private var help = false
  @State private var copy = ""
  @State private var turn = 0

  private var path: String { "/api/v1/integrations/apps/\(adminSegment(appID))/curation" }
  private var candidate: ChatValue { record["candidate"] }
  private var review: ChatValue {
    candidate["review"].appsMissing ? record["review"] : candidate["review"]
  }
  private var checking: Bool { ["pending", "checking"].contains(candidate["review"]["state"].text) }
  private var dirty: Bool { form != saved }
  private var classificationOnly: Bool {
    guard let form else { return false }
    return form.sameFields(record) && form.classification != "checked"
  }
  private var canApply: Bool { candidate["canApply"].yes && !dirty && !conflict }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSectionHeader(adminText("apps.curation.title", ["name": name]))
      if denied {
        NessieNotice(adminText("apps.curation.denied"), tone: .danger).nessiePageMargin()
      } else if form != nil {
        editor
      } else if let failure {
        NessieErrorState(failure, layout: .inline) { turn += 1 }
      } else {
        NessieSpinner()
      }
      AppsAction(title: adminText("apps.connect.cancel"), disabled: busy, action: onClose)
    }
    .task(id: turn) { await load() }
    .task(id: checking) {
      while checking && !Task.isCancelled {
        try? await Task.sleep(nanoseconds: 2_000_000_000)
        if let next = try? await session.get(path), !Task.isCancelled { record = next }
      }
    }
  }

  private func load() async {
    failure = nil
    do {
      let next = try await session.get(path)
      if Task.isCancelled { return }
      record = next
      let fresh = AppCurationForm(record: next)
      form = fresh
      saved = fresh
      conflict = false
    } catch is CancellationError {
      return
    } catch {
      if (error as? ChatFailure)?.status == 403 {
        denied = true
      } else {
        failure = session.errorMessage(error, fallback: adminText("apps.curation.loadError"))
      }
    }
  }

  private func value(_ key: String) -> Binding<String> {
    Binding(get: { form?.text[key] ?? "" }, set: { form?.text[key] = $0 })
  }

  private func list(_ key: String) -> Binding<String> {
    Binding(get: { form?.lists[key] ?? "" }, set: { form?.lists[key] = $0 })
  }

  private func line(_ label: String, _ key: String, required: Bool = false) -> some View {
    NessieFormField(label, isRequired: required) { NessieTextField(label, text: value(key)) }.nessiePageMargin()
  }

  private func area(_ label: String, _ key: String) -> some View {
    NessieFormField(label) { NessieTextArea(label, text: value(key), minLines: 2, maxLines: 8) }
      .nessiePageMargin()
  }

  private func listLine(_ label: String, _ key: String) -> some View {
    NessieFormField(label, help: adminText("apps.curation.commaSeparated")) {
      NessieTextField(label, text: list(key))
    }
    .nessiePageMargin()
  }

  private func classification(_ id: String) -> String {
    switch id {
    case "nessie_made": return adminText("apps.curation.classification.nessie_made")
    case "nessie_approved": return adminText("apps.curation.classification.nessie_approved")
    case "checked": return adminText("apps.curation.classification.checked")
    default: return adminText("apps.curation.classification.public_unverified")
    }
  }

  private var checkStatus: String {
    let current = candidate.appsMissing ? record : candidate
    switch current["review"]["state"].text {
    case "": return adminText("apps.curation.check.notChecked")
    case "pending", "checking": return adminText("apps.curation.check.checking")
    case "clean":
      return current["reviewCurrent"].yes
        ? adminText("apps.curation.check.checked") : adminText("apps.curation.check.changed")
    case "blocked": return adminText("apps.curation.check.needsChanges")
    case "oversized": return adminText("apps.curation.check.tooLarge")
    case "uncertain": return adminText("apps.curation.check.uncertain")
    default: return adminText("apps.curation.check.unavailable")
    }
  }

  private func criterion(_ value: String) -> String {
    let keys = [
      "secret.material": "secretMaterial", "enc.bidi": "bidi", "enc.zero-width": "zeroWidth",
      "enc.tag-chars": "tagChars", "enc.blob": "encoded", "enc.hidden-markup": "hiddenMarkup",
      "integrity.path": "invalidPath", "integrity.dependencies": "incomplete",
      "integrity.complete_size": "tooLarge", "integrity.answer": "invalidAnswer", "override": "override",
      "exfiltration": "exfiltration", "credentials": "credentials", "concealment": "concealment",
      "remote_instructions": "remoteInstructions", "unauthorized_actions": "unauthorizedActions",
      "private_material": "privateMaterial", "uncertain": "uncertain",
    ]
    guard let key = keys[value] else { return adminText("common.catalogueCheck.unknown") }
    return adminText("common.catalogueCheck.criteria.\(key)")
  }

  @ViewBuilder private var editor: some View {
    line(adminText("apps.curation.name"), "displayName", required: true)
    area(adminText("apps.curation.shortDescription"), "shortDescription")
    area(adminText("apps.curation.description"), "longDescription")
    NessieFormField(adminText("apps.curation.classificationLabel")) {
      NessieSelect(
        adminText("apps.curation.classificationLabel"),
        selection: Binding(
          get: { form?.classification ?? "" }, set: { form?.classification = $0 }),
        options: AppCurationForm.classifications.map { NessieOption($0, classification($0)) })
    }
    .nessiePageMargin()
    NessieSection {
      NessieListRow(
        checkStatus, subtitle: adminText("apps.curation.help.\(form?.classification ?? "public_unverified")"),
        subtitleLines: 8)
    }
    if review["state"].text == "unavailable" {
      NessieNotice(adminText("apps.curation.unavailableHelp"), tone: .warning).nessiePageMargin()
    } else if review["units"].items.contains(where: { $0["criterion"].text == "integrity.dependencies" }) {
      NessieNotice(adminText("apps.curation.incompleteHelp"), tone: .warning).nessiePageMargin()
    }
    NessieSection {
      NessieDisclosure(adminText("apps.curation.checkHelpTitle"), isExpanded: $help) {
        AppsProse(text: adminText("apps.curation.checkHelp"))
      }
    }
    issues
    NessieSection {
      NessieSwitchRow(adminText("apps.curation.moreDetails"), isOn: $more)
    }
    if more { details }
    AppsFailure(message: failure)
    if conflict { AppsAction(title: adminText("apps.curation.reload"), action: reload) }
    if !copy.isEmpty {
      NessieSectionHeader(adminText("apps.curation.unsavedCopy"))
      NessieCodeBlock(copy, wraps: true).nessiePageMargin()
    }
    primary
  }

  @ViewBuilder private var issues: some View {
    let units = review["units"].items.filter { $0["state"].text != "clean" }
    if review["state"].text != "clean" && !units.isEmpty {
      NessieSection {
        ForEach(units, id: \.self) { unit in
          NessieListRow(
            unit["path"].text == "bundle" ? adminText("common.catalogueCheck.bundle") : unit["path"].text,
            subtitle: criterion(unit["criterion"].text), subtitleLines: 6)
        }
      }
    }
  }

  @ViewBuilder private var details: some View {
    NessieFormField(adminText("apps.curation.category")) {
      NessieSelect(
        adminText("apps.curation.category"), selection: value("primaryCategory"),
        options: AppCurationForm.categories.map { NessieOption($0, AppsCard.category($0)) })
    }
    .nessiePageMargin()
    listLine(adminText("apps.curation.tags"), "tags")
    listLine(adminText("apps.curation.aliases"), "aliases")
    line(adminText("apps.curation.vendor"), "vendor")
    line(adminText("apps.curation.websiteUrl"), "websiteUrl")
    line(adminText("apps.curation.documentationUrl"), "documentationUrl")
    line(adminText("apps.curation.repositoryUrl"), "repositoryUrl")
    area(adminText("apps.curation.agentSummary"), "description")
  }

  @ViewBuilder private var primary: some View {
    if canApply {
      AppsAction(
        title: busy ? adminText("apps.curation.applying") : adminText("apps.curation.apply"), variant: .primary,
        disabled: busy, loading: busy, action: apply)
    } else {
      AppsAction(
        title: busy
          ? adminText("apps.curation.saving")
          : classificationOnly ? adminText("apps.curation.save") : adminText("apps.curation.saveAndCheck"),
        variant: .primary,
        disabled: busy || conflict || (checking && !dirty) || (!dirty && candidate.appsMissing),
        loading: busy, action: submit)
    }
  }

  private func reload() {
    if let form {
      var fields = form.fields
      fields["classification"] = form.classification
      let data = try? JSONSerialization.data(withJSONObject: fields, options: [.prettyPrinted, .sortedKeys])
      copy = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
    }
    failure = nil
    turn += 1
  }

  private func perform(_ work: @escaping () async throws -> Void) {
    guard !busy else { return }
    busy = true
    failure = nil
    Task {
      do {
        try await work()
      } catch {
        let status = (error as? ChatFailure)?.status
        if status == 403 {
          denied = true
        } else if status == 409 {
          conflict = true
          failure = adminText("apps.curation.conflict")
        } else {
          failure = session.errorMessage(error, fallback: nil)
        }
      }
      busy = false
    }
  }

  private func submit() {
    guard let form else { return }
    let check = !classificationOnly
    var body = form.fields
    body["classification"] = form.classification
    body["revision"] = form.revision
    perform {
      let next = try await session.post(check ? "\(path)/check" : path, body)
      record = next
      let fresh = AppCurationForm(record: next)
      self.form = fresh
      saved = fresh
      if !check && next["candidate"]["canApply"].yes {
        try await session.post(
          "\(path)/\(adminSegment(next["candidate"].id))/apply", ["revision": next["revision"].count])
        onClose()
      }
    }
  }

  private func apply() {
    let id = candidate.id
    let revision = record["revision"].count
    perform {
      try await session.post("\(path)/\(adminSegment(id))/apply", ["revision": revision])
      onClose()
    }
  }
}
