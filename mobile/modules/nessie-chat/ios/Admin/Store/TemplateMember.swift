import NessieUI
import SwiftUI

/// `/admin/advanced/agent-templates/:key/add-agent` and `.../agents/:memberId`: one agent of a template.
struct TemplateMemberScreen: View {
  let session: AdminSession
  let templateKey: String
  let memberID: String?
  @State private var detail: ChatValue?
  @State private var failure: String?
  @State private var attempt = 0

  private var member: ChatValue? {
    guard let memberID else { return nil }
    return detail?["draft"]["agents"].items.first { $0.id == memberID }
  }

  private var title: String {
    if memberID == nil { return adminText("agentStore.templates.agent.addTitle") }
    return member?["name"].text ?? adminText("agentStore.templates.title")
  }

  var body: some View {
    AdminScreen(title: title, path: session.route.path) {
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        if let detail {
          if memberID != nil && member == nil {
            NessieEmptyState(adminText("agentStore.templates.agent.notFound")) {}
          } else {
            TemplateMemberForm(session: session, detail: detail, member: member)
          }
        } else if let failure {
          NessieErrorState(failure, retry: { attempt += 1 })
        } else {
          NessieSpinner()
        }
      }
      .task(id: attempt) { await read() }
    }
  }

  /// Read once: a later answer must never put another writer's revision under an open form.
  @MainActor private func read() async {
    guard detail == nil else { return }
    do {
      let answer = try await session.get(StoreText.templates + "/" + adminSegment(templateKey))
      try Task.checkCancellation()
      detail = answer
      failure = nil
    } catch {
      guard !Task.isCancelled else { return }
      failure = (error as? ChatFailure)?.status == 404
        ? adminText("agentStore.templates.notFound")
        : adminText("agentStore.templates.loadError")
    }
  }
}

private struct TemplateMemberLink: Identifiable {
  let id: Int
  var from: String
  var purpose: String
}

private struct TemplateMemberForm: View {
  let session: AdminSession
  let detail: ChatValue
  let member: ChatValue?
  @State private var name: String
  @State private var role: String
  @State private var instructions: String
  @State private var personality: String
  @State private var level: String
  @State private var skill: String
  @State private var pageSkills: String
  @State private var limitTools: Bool
  @State private var categories: [String]
  @State private var links: [TemplateMemberLink]
  @State private var serial: Int
  @State private var errors: Set<String> = []
  @State private var problem: String?
  @State private var busy = false
  @State private var removing = false

  init(session: AdminSession, detail: ChatValue, member: ChatValue?) {
    self.session = session
    self.detail = detail
    self.member = member
    let package = detail["draft"]
    var start: [TemplateMemberLink] = []
    if let member {
      for (index, link) in TemplatePackage.links(package, to: member.id).enumerated() {
        start.append(TemplateMemberLink(id: index, from: link["from"].text, purpose: link["purpose"].text))
      }
    } else {
      start.append(TemplateMemberLink(id: 0, from: package["lead"].text, purpose: ""))
    }
    let agent = member ?? .null
    _name = State(initialValue: agent["name"].text)
    _role = State(initialValue: agent["role"].text)
    _instructions = State(initialValue: agent["instructions"].text)
    _personality = State(initialValue: agent["personality"].text)
    _level = State(initialValue: member == nil ? "lowest" : agent["level"].text)
    _skill = State(initialValue: agent["skill"].text)
    _pageSkills = State(initialValue: agent["pageSkills"].items.map(\.text).joined(separator: ", "))
    _limitTools = State(initialValue: agent["toolCategories"] != .null)
    _categories = State(initialValue: agent["toolCategories"].items.map(\.text))
    _links = State(initialValue: start)
    _serial = State(initialValue: start.count)
  }

  private var package: ChatValue { detail["draft"] }
  private var lead: Bool { member != nil && member?.id == package["lead"].text }
  private var exactTools: Bool { (member?["tools"] ?? .null) != .null || (member?["apps"] ?? .null) != .null }
  private var exactSkills: Bool { (member?["skillPolicy"] ?? .null) != .null }

  private var coordinators: [ChatValue] {
    guard let member else { return package["agents"].items }
    return TemplatePackage.coordinators(package, for: member.id)
  }

  var body: some View {
    StoreNote(member == nil
      ? adminText("agentStore.templates.agent.addIntro")
      : adminText("agentStore.templates.agent.editIntro"))
    StoreBlock {
      line("name", text: $name, limit: 80, help: false)
      line("role", text: $role, limit: 200, help: true)
    }
    if !lead { handedBy }
    StoreBlock {
      area("instructions", text: $instructions, required: true)
      area("personality", text: $personality, required: false)
      levelField
    }
    if !exactTools { tools }
    if !exactSkills {
      StoreBlock {
        optional("skill", text: $skill)
        optional("pageSkills", text: $pageSkills)
      }
    }
    if let member { AgentTemplateExtras(session: session, detail: detail, agent: member) }
    actions
  }

  private func limited(_ text: Binding<String>, _ limit: Int) -> Binding<String> {
    Binding(get: { text.wrappedValue }, set: { text.wrappedValue = String($0.prefix(limit)) })
  }

  private func message(_ id: String) -> String? {
    errors.contains(id) ? adminText("agentStore.templates.required") : nil
  }

  private func line(_ id: String, text: Binding<String>, limit: Int, help: Bool) -> some View {
    NessieFormField(
      adminText("agentStore.templates.agent." + id), isRequired: true,
      help: help ? adminText("agentStore.templates.agent." + id + "Help") : nil, error: message(id)
    ) {
      NessieTextField("", text: limited(text, limit), hasError: errors.contains(id))
    }
  }

  private func area(_ id: String, text: Binding<String>, required: Bool) -> some View {
    NessieFormField(
      adminText("agentStore.templates.agent." + id), isRequired: required,
      help: adminText("agentStore.templates.agent." + id + "Help"), error: message(id)
    ) {
      NessieTextArea("", text: limited(text, 20_000), minLines: 4, maxLines: 16, hasError: errors.contains(id))
    }
  }

  private func optional(_ id: String, text: Binding<String>) -> some View {
    NessieFormField(
      adminText("agentStore.templates.agent." + id),
      help: adminText("agentStore.templates.agent." + id + "Help")
    ) {
      NessieTextField("", text: text)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
    }
  }

  private var handedBy: some View {
    Group {
      NessieNotice(
        adminText("agentStore.templates.agent.handedByHelp"),
        title: adminText("agentStore.templates.agent.handedBy"), tone: .neutral) {}
      .nessiePageMargin()
      ForEach($links) { $link in
        StoreBlock {
          NessieFormField(
            adminText("agentStore.templates.agent.handedByAgent"), isRequired: true,
            error: message("from-" + String(link.id))
          ) {
            coordinatorSelect($link.from, error: errors.contains("from-" + String(link.id)))
          }
          NessieFormField(
            adminText("agentStore.templates.agent.purpose"), isRequired: true,
            help: adminText("agentStore.templates.agent.purposeHelp"),
            error: message("purpose-" + String(link.id))
          ) {
            NessieTextArea(
              "", text: limited($link.purpose, 1000), minLines: 2, maxLines: 8,
              hasError: errors.contains("purpose-" + String(link.id)))
          }
          if links.count > 1 {
            NessieLink(adminText("agentStore.templates.agent.removeLink"), destructive: true) {
              let gone = link.id
              links.removeAll { $0.id == gone }
            }
            .disabled(busy)
          }
        }
      }
      if links.count < coordinators.count {
        StoreBlock {
          NessieButton(adminText("agentStore.templates.agent.addLink"), icon: .plus, fullWidth: true) {
            links.append(TemplateMemberLink(id: serial, from: "", purpose: ""))
            serial += 1
          }
          .disabled(busy)
        }
      }
    }
  }

  private func coordinatorSelect(_ from: Binding<String>, error: Bool) -> some View {
    let choose = adminText("agentStore.templates.agent.chooseAgent")
    return NessieSelect(
      choose,
      selection: Binding<String?>(
        get: { from.wrappedValue.isEmpty ? nil : from.wrappedValue },
        set: { from.wrappedValue = $0 ?? "" }),
      options: coordinators.map { NessieOption($0.id, $0["name"].text) }, hasError: error)
  }

  private var levelField: some View {
    let label = adminText("agentStore.templates.agent.level")
    var options = [
      NessieOption("", adminText("agentStore.templates.agent.levelDefault")),
      NessieOption("lowest", adminText("agentStore.templates.agent.levelLowest"))
    ]
    options += ["low", "medium", "high", "xhigh", "max", "ultra"].map {
      NessieOption($0, adminText("modelTiers.tiers." + $0 + ".name"))
    }
    return NessieFormField(label, help: adminText("agentStore.templates.agent.levelHelp")) {
      NessieSelect(label, selection: $level, options: options)
    }
  }

  private var tools: some View {
    NessieSection(
      adminText("agentStore.templates.agent.tools"), footer: adminText("agentStore.templates.agent.toolsHelp")
    ) {
      NessieSwitchRow(adminText("agentStore.templates.agent.toolsLimit"), isOn: $limitTools)
      if limitTools {
        ForEach(templateToolCategories) { category in
          NessieSwitchRow(
            category.label, detail: category.detail,
            isOn: Binding(
              get: { categories.contains(category.id) },
              set: { chosen in
                categories.removeAll { $0 == category.id }
                if chosen { categories.append(category.id) }
              }))
        }
      }
    }
    .disabled(busy)
  }

  private var actions: some View {
    StoreBlock {
      if !errors.isEmpty {
        NessieNotice(adminText("agentStore.templates.required"), tone: .danger) {}
      } else if let problem {
        NessieNotice(problem, tone: .danger) {}
      }
      NessieButton(
        busy
          ? adminText("agentStore.templates.saving")
          : member == nil
          ? adminText("agentStore.templates.agent.add")
          : adminText("agentStore.templates.save"),
        variant: .primary, fullWidth: true, isLoading: busy
      ) {
        Task { await submit() }
      }
      .disabled(busy)
      NessieButton(adminText("agentStore.templates.cancel"), variant: .plain, fullWidth: true) { done() }
        .disabled(busy)
      if member != nil && !lead {
        NessieButton(
          adminText("agentStore.templates.agent.remove"), variant: .plain, destructive: true, fullWidth: true
        ) {
          removing = true
        }
        .disabled(busy)
      }
    }
    .nessieConfirm(
      adminText("agentStore.templates.agent.remove"), isPresented: $removing,
      message: adminText("agentStore.templates.confirm.removeAgent", ["name": member?["name"].text ?? ""]),
      confirmTitle: adminText("agentStore.templates.agent.remove"),
      cancelTitle: adminText("agentStore.templates.cancel"), destructive: true
    ) {
      Task { await remove() }
    }
  }

  private func done() {
    session.open(TemplatePackage.templatePath(detail["key"].text))
  }

  private func missing() -> Set<String> {
    var missing: Set<String> = []
    for (id, value) in [("name", name), ("role", role), ("instructions", instructions)]
    where StoreText.trimmed(value).isEmpty {
      missing.insert(id)
    }
    if !lead {
      for link in links {
        if link.from.isEmpty { missing.insert("from-" + String(link.id)) }
        if StoreText.trimmed(link.purpose).isEmpty { missing.insert("purpose-" + String(link.id)) }
      }
    }
    return missing
  }

  /// The agent as the form leaves it; everything the form does not edit travels on as it came.
  private func written() -> [String: Any] {
    var agent = member?.foundation as? [String: Any] ?? [:]
    let taken = Set(package["agents"].items.map(\.id))
    let id = member?.id ?? TemplatePackage.slug(name, taken: taken, limit: 30)
    agent["id"] = id
    agent["instructions"] = StoreText.trimmed(instructions)
    agent["name"] = StoreText.trimmed(name)
    agent["personality"] = StoreText.trimmed(personality)
    agent["role"] = StoreText.trimmed(role)
    // A cleared choice is an absent field, never an empty one.
    for key in ["level", "skill", "pageSkills", "toolCategories"] { agent.removeValue(forKey: key) }
    if !level.isEmpty { agent["level"] = level }
    let chosenSkill = StoreText.trimmed(skill)
    if !exactSkills && !chosenSkill.isEmpty {
      agent["skill"] = chosenSkill
      let pages = pageSkills.split { $0.isWhitespace || $0 == "," }.map(String.init)
      if !pages.isEmpty { agent["pageSkills"] = pages }
    }
    if !exactTools && limitTools { agent["toolCategories"] = categories }
    let handedBy = lead ? [] : links.map { (from: $0.from, purpose: StoreText.trimmed($0.purpose)) }
    return TemplatePackage.writing(package, agent: agent, id: id, handedBy: handedBy)
  }

  @MainActor private func submit() async {
    problem = nil
    errors = missing()
    guard errors.isEmpty else { return }
    await send(written())
  }

  @MainActor private func remove() async {
    guard let member else { return }
    problem = nil
    errors = []
    await send(TemplatePackage.removing(package, member: member.id))
  }

  @MainActor private func send(_ next: [String: Any]) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      try await session.put(
        StoreText.templates + "/" + adminSegment(detail["key"].text),
        ["package": next, "revision": detail["revision"].count])
      done()
    } catch {
      problem = TemplatePackage.problems(error, adminText("agentStore.templates.saveFailed"))
    }
  }
}
