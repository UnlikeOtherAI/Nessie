import AuthenticationServices
import NessieUI
import OSLog
import SwiftUI

/// `/dev/deeptest` and `/dev/deeptest/agreement`: what stands between a person and their first review, then
/// the security projects and who may open them. Access checks and people are never kept for later.
struct DevDeepTest: View {
  let api: ChatAPI
  let agreement: Bool
  let open: (String) -> Void

  @Environment(\.nativeClientsPageVisible) private var visible
  @Environment(\.scenePhase) private var phase
  @Environment(\.webAuthenticationSession) private var browser
  @StateObject private var writer: ProjectWriter
  @State private var data: ChatValue?
  @State private var directory: ChatValue?
  @State private var failed = false
  @State private var tab = "projects"
  @State private var asking = false
  @State private var creating = false

  init(api: ChatAPI, agreement: Bool, open: @escaping (String) -> Void) {
    self.api = api
    self.agreement = agreement
    self.open = open
    _writer = StateObject(wrappedValue: ProjectWriter(api: api, projectID: ""))
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await read() }) {
      if failed {
        NessieErrorState(projectsText("common.forms.actionFailed")) { Task { await read() } }
      } else if let data {
        let access = data["access"]
        if agreement {
          DeepTestAgreement(writer: writer, access: access, document: data["document"]) { open("/dev/deeptest") }
        } else if deepGranted(access) {
          home(access, document: data["document"])
        } else {
          welcome(access)
        }
      } else {
        NessieSkeleton(.detail)
      }
    }
    .navigationTitle(deepText(agreement ? "agreement.title" : "title"))
    .nessieSheet(deepText("ask.title"), isPresented: $asking, size: .large) {
      DeepTestAskToSign(writer: writer, organisation: data?["access"]["organisation"].text ?? "") {
        asking = false
      }
    }
    .nessieSheet(deepText("newProject"), isPresented: $creating, size: .large) {
      DeepTestNewProject(
        api: api, organisation: data?["access"]["organisation"].text ?? "", open: open,
        created: { writer.revision += 1 }, close: { creating = false })
    }
    .nessieToast($writer.toast)
    .task(id: [String(writer.revision), String(visible && phase == .active)]) {
      guard visible, phase == .active else { return }
      while !Task.isCancelled && api.isActive {
        await read()
        do { try await Task.sleep(for: .seconds(30)) } catch { return }
      }
    }
  }

  // MARK: Before the reader may use it

  @ViewBuilder private func welcome(_ access: ChatValue) -> some View {
    let organisation = ["organisation": access["organisation"].text]
    let joining = access["agreement"]["state"].text == "signed"
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      Text(deepText("welcome.lead")).nessieText(.body, .ink)
      Text(deepText("welcome.how")).nessieText(.footnote, .inkMuted)
    }
    .nessiePageMargin()
    NessieSection(deepText("welcome.example.group")) {
      NessieListRow(
        deepText("welcome.example.title"), subtitle: deepText("welcome.example.text"), leading: .icon(.file),
        accessory: .chevron
      ) { open(DevDeepTestExample.path) }
    }
    NessieSectionHeader(deepText(joining ? "welcome.joinTitle" : "welcome.stepsTitle"))
    Text(deepText(joining ? "welcome.joinText" : "welcome.stepsText", organisation))
      .nessieText(.footnote, .inkMuted).nessiePageMargin()
    identityStep(access)
    agreementStep(access)
    projectStep(access)
  }

  @ViewBuilder private func identityStep(_ access: ChatValue) -> some View {
    let identity = access["identity"]
    let state = identity["state"].text
    NessieCard {
      NessieCardHeader("1. " + deepText("steps.identity.title"))
      Text(state == "verified"
        ? deepText("steps.identity.verified", ["name": identity["name"].text, "date": deepDate(identity["at"].text)])
        : deepText("steps.identity.text")).nessieText(.footnote, .inkMuted)
      if state == "checking" { NessieNotice(deepText("steps.identity.checking"), tone: .info) }
      if state == "refused" {
        NessieNotice(deepText("steps.identity.refused.lead", [
          "reason": deepText("steps.identity.refused." + identity["reason"].text)
        ]), tone: .danger)
      }
      if state == "none" || state == "refused" {
        NessieButton(
          deepText(state == "refused" ? "steps.identity.again" : "steps.identity.action"), variant: .primary,
          isLoading: writer.busy
        ) { Task { await verify() } }
      }
    }
    .nessiePageMargin()
  }

  @ViewBuilder private func agreementStep(_ access: ChatValue) -> some View {
    let agreement = access["agreement"]
    let signed = agreement["state"].text == "signed"
    let verified = access["identity"]["state"].text == "verified"
    let organisation = ["organisation": access["organisation"].text]
    NessieCard {
      NessieCardHeader("2. " + deepText("steps.agreement.title", organisation))
      Text(signed
        ? deepText("steps.agreement.signed", [
          "by": agreement["by"].text, "role": agreement["role"].text, "date": deepDate(agreement["at"].text)
        ])
        : deepText("steps.agreement.text", organisation)).nessieText(.footnote, .inkMuted)
      if agreement["state"].text == "asked" {
        NessieNotice(deepText("steps.agreement.asked", [
          "name": agreement["askedName"].text, "date": deepDate(agreement["askedAt"].text)
        ]), tone: .info)
      }
      if !signed && !verified { Text(deepText("steps.agreement.later")).nessieText(.caption, .inkSubtle) }
      NessieButtonRow {
        NessieButton(
          deepText(verified && !signed ? "steps.agreement.action" : "steps.agreement.read"),
          variant: verified && !signed ? .primary : .secondary, size: .compact
        ) { open("/dev/deeptest/agreement") }
        if verified && !signed {
          NessieButton(
            deepText(agreement["state"].text == "asked" ? "steps.agreement.askOther" : "steps.agreement.ask"),
            size: .compact
          ) { asking = true }
        }
      }
    }
    .nessiePageMargin()
  }

  @ViewBuilder private func projectStep(_ access: ChatValue) -> some View {
    let waiting = access["waiting"].items
    let verified = access["identity"]["state"].text == "verified"
    let signed = access["agreement"]["state"].text == "signed"
    NessieCard {
      if !waiting.isEmpty && !verified {
        NessieCardHeader("3. " + projectsCount("deepTest.steps.open.title", waiting.count)
          .replacingOccurrences(of: "{{project}}", with: waiting[0]["name"].text))
        ForEach(waiting, id: \.id) { project in
          Text(deepText("steps.open.added", [
            "date": deepDate(project["addedAt"].text), "name": project["addedBy"].text,
            "project": project["name"].text
          ])).nessieText(.footnote, .inkMuted)
        }
        Text(deepText("steps.open.later")).nessieText(.caption, .inkSubtle)
      } else {
        NessieCardHeader("3. " + deepText("steps.project.title"))
        Text(deepText("steps.project.text")).nessieText(.footnote, .inkMuted)
        Text(deepText(verified ? "steps.project.laterAgreement"
          : signed ? "steps.project.laterIdentity" : "steps.project.later"))
          .nessieText(.caption, .inkSubtle)
      }
    }
    .nessiePageMargin()
  }

  // MARK: Once they may

  @ViewBuilder private func home(_ access: ChatValue, document: ChatValue) -> some View {
    Text(deepText("home.description")).nessieText(.footnote, .inkMuted).nessiePageMargin()
    NessieTabStrip(selection: $tab, tabs: [
      NessieTab("projects", deepText("home.tabs.projects")), NessieTab("access", deepText("home.tabs.access"))
    ])
    if tab == "access" {
      accessTab(access, document: document)
    } else if let directory {
      projects(directory["projects"].items)
    } else {
      NessieNotice(projectsText("common.forms.actionFailed"), tone: .danger).nessiePageMargin()
    }
  }

  @ViewBuilder private func projects(_ rows: [ChatValue]) -> some View {
    if rows.isEmpty {
      NessieEmptyState(
        deepText("projects.empty.title"), message: deepText("projects.empty.text"), icon: .shieldAlert)
    } else {
      NessieSection {
        ForEach(rows, id: \.id) { row in
          let state = row["review"]["state"].text
          NessieListRow(
            row["name"].text,
            subtitle: deepProjectSource(row["repository"]),
            meta: deepProjectStanding(row),
            accessory: .pill(deepText("reviewState." + (state.isEmpty ? "none" : state)), tone: deepReviewTone(state)),
            subtitleLines: 2
          ) { open(ProjectsRoute.security(row.id)) }
        }
      }
    }
    NessieButton(deepText("newProject"), icon: .plus, variant: .primary, fullWidth: true) { creating = true }
      .nessiePageMargin()
  }

  @ViewBuilder private func accessTab(_ access: ChatValue, document: ChatValue) -> some View {
    let agreement = access["agreement"]
    let identity = access["identity"]
    NessieSection(deepText("access.agreement.title")) {
      NessieListRow(deepText("access.agreement.organisation"), accessory: .value(access["organisation"].text))
      NessieListRow(
        deepText("access.agreement.signedBy"),
        subtitle: deepText("access.agreement.signer", [
          "by": agreement["by"].text, "role": agreement["role"].text
        ]))
      NessieListRow(deepText("access.agreement.signedOn"), accessory: .value(deepDate(agreement["at"].text)))
      NessieListRow(
        deepText("access.agreement.versionLabel"),
        subtitle: deepText("agreement.version", [
          "version": document["version"].text, "date": deepDate(document["revisedAt"].text)
        ]))
      NessieListRow(deepText("steps.agreement.read"), accessory: .chevron) { open("/dev/deeptest/agreement") }
    }
    NessieSection(deepText("access.you.title")) {
      NessieListRow(deepText(
        "steps.identity.verified", ["name": identity["name"].text, "date": deepDate(identity["at"].text)]))
    }
    let people = directory?["people"].items ?? []
    if !people.isEmpty {
      NessieSection(deepText("access.people.title"), footer: deepText("access.people.text")) {
        ForEach(people, id: \.id) { person in
          let state = person["state"].text
          let verifiedAt = person["verifiedAt"].text
          NessieListRow(
            person["name"].text,
            subtitle: person["projects"].items.map(\.text).joined(separator: ", "),
            meta: state == "verified" && !verifiedAt.isEmpty
              ? deepText("access.people.verifiedOn", ["date": deepDate(verifiedAt)])
              : deepText("access.people.note." + state),
            accessory: .pill(deepText("access.people.state." + state), tone: deepPersonTone(state)))
        }
      }
    }
  }

  // MARK: Reads

  /// Stripe's check happens in the system browser and comes back to this app, which then asks the server how
  /// it went. Closing the browser asks too.
  @MainActor private func verify() async {
    await writer.change("common.forms.actionFailed", refusal: { $0.localizedDescription }) {
      let back = api.endpoint.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
      let identity = ClientsConnections.appIdentity()
      let state = UUID().uuidString.lowercased()
      let returnUrl = back + "/api/v1/integrations/deeptest/kyc/return?app=" + identity.app + "&state=" + state
      let started = try await api.get(deepTestRoot + "/kyc/start", "POST", ["returnUrl": returnUrl])
      guard started["status"].text != "verified" else { return }
      guard api.isActive, let url = URL(string: started["url"].text), url.scheme == "https" else {
        throw ChatFailure(message: projectsText("common.forms.actionFailed"))
      }
      do {
        let returned = try await browser.authenticate(using: url, callbackURLScheme: identity.scheme)
        guard ClientsConnections.validCallback(returned, scheme: identity.scheme, provider: "deeptest", state: state)
        else { throw ChatFailure(message: projectsText("common.forms.actionFailed")) }
      } catch let closed as ASWebAuthenticationSessionError where closed.code == .canceledLogin {
        ProjectWriter.log.debug("The identity check page was closed")
      }
      _ = try await api.get(deepTestRoot + "/kyc/refresh", "POST", [:])
    }
  }

  @MainActor private func read() async {
    do {
      let next = try await api.get(deepTestRoot + "/access")
      var projects: ChatValue?
      if !agreement && deepGranted(next["access"]) {
        let result = try await api.get(deepTestRoot + "/projects")
        if result["locked"] == .flag(false) { projects = result }
      }
      guard !Task.isCancelled, api.isActive else { return }
      data = next
      directory = projects
      failed = false
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      ProjectWriter.log.notice("DeepTest was not read: \(error.localizedDescription, privacy: .public)")
      failed = true
      data = nil
      directory = nil
    }
  }
}

/// Where a security project's code is: the host, the repository and the branch.
private func deepProjectSource(_ repository: ChatValue) -> String {
  [deepText("host." + repository["host"].text), repository["label"].text, repository["branch"].text]
    .filter { !$0.isEmpty }.joined(separator: " · ")
}

/// How the latest review stands (its progress, or the day it ran) and what is still open.
private func deepProjectStanding(_ row: ChatValue) -> String {
  let review = row["review"]
  if review == .null { return deepText("projects.notReviewed") }
  var line = ""
  if review["state"].text == "running" {
    let parts = review["parts"].items
    let total = parts.map { $0["total"].count }.reduce(0, +)
    let done = parts.map { $0["done"].count }.reduce(0, +)
    let percent = total > 0 ? Int((Double(done) / Double(total) * 100).rounded()) : 0
    line = deepText("projects.checked", ["percent": String(percent)])
  } else if review["state"].text != "preparing" {
    let finished = review["finishedAt"].text
    line = deepDate(finished.isEmpty ? review["startedAt"].text : finished)
  }
  let totals = ["critical", "high", "medium", "low"].compactMap { level -> String? in
    let count = row["open"][level].count
    return count > 0 ? deepText("projects.openCount", [
      "count": String(count), "severity": deepText("severity." + level)
    ]) : nil
  }
  let open = totals.isEmpty ? deepText("projects.nothingOpen") : totals.joined(separator: " · ")
  return line.isEmpty ? open : line + " · " + open
}
