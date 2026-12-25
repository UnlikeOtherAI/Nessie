import NessieUI
import SwiftUI

private func templateCounted(_ count: Int, one: String, other: String) -> String {
  count == 1 ? one : other
}

/// The team as the lead sees it: each agent, who hands it work and what it may do.
struct AgentTemplateTeam: View {
  let session: AdminSession
  let detail: ChatValue

  private var draft: ChatValue { detail["draft"] }
  private var key: String { detail["key"].text }

  var body: some View {
    StoreNote(
      adminText("agentStore.templates.team.description." + draft["placement"].text) + "\n"
        + adminText("agentStore.templates.team.openHint"))
    StoreBlock {
      NessieButton(adminText("agentStore.templates.team.addAgent"), icon: .plus, fullWidth: true) {
        session.open(TemplatePackage.templatePath(key) + "/add-agent")
      }
    }
    NessieSection {
      ForEach(TemplatePackage.agentsInOrder(draft), id: \.id) { agent in entry(agent) }
    }
  }

  private func entry(_ agent: ChatValue) -> some View {
    let lead = agent.id == draft["lead"].text
    return NessieListRow(
      agent["name"].text, subtitle: lines(agent, lead: lead),
      meta: lead ? adminText("agentStore.templates.team.lead") : nil,
      leading: .avatar(NessieAvatar(name: agent["name"].text, shape: .tile)), accessory: .chevron,
      subtitleLines: 20, action: { session.open(TemplatePackage.memberPath(key, agent.id)) })
  }

  private func lines(_ agent: ChatValue, lead: Bool) -> String {
    let from: String
    if lead {
      from = adminText("agentStore.templates.team.leadFrom." + draft["placement"].text)
    } else {
      from = TemplatePackage.links(draft, to: agent.id)
        .map { TemplatePackage.name(draft, $0["from"].text) + " · " + $0["purpose"].text }
        .joined(separator: "\n")
    }
    var lines = [
      agent["role"].text, adminText("agentStore.templates.team.handedWorkBy") + " · " + from,
      level(agent), tools(agent)
    ]
    let documents = agent["documents"].items.count
    if documents > 0 {
      lines.append(templateCounted(
        documents, one: adminText("agentStore.templates.team.documents_one", ["count": "1"]),
        other: adminText("agentStore.templates.team.documents", ["count": String(documents)])))
    }
    let checklists = agent["checklists"].items.count
    if checklists > 0 {
      lines.append(templateCounted(
        checklists, one: adminText("agentStore.templates.team.checklists_one", ["count": "1"]),
        other: adminText("agentStore.templates.team.checklists", ["count": String(checklists)])))
    }
    return StoreText.joined(lines, "\n")
  }

  private func level(_ agent: ChatValue) -> String {
    let level = agent["level"].text
    if level.isEmpty { return adminText("agentStore.templates.agent.levelDefault") }
    if level == "lowest" { return adminText("agentStore.templates.agent.levelLowest") }
    return adminText("modelTiers.tiers." + level + ".name")
  }

  private func tools(_ agent: ChatValue) -> String {
    if agent["tools"] != .null || agent["apps"] != .null {
      return adminText("agentStore.templates.team.toolsExact")
    }
    guard agent["toolCategories"] != .null else { return adminText("agentStore.templates.team.toolsOrdinary") }
    let count = agent["toolCategories"].items.count
    return templateCounted(
      count, one: adminText("agentStore.templates.team.toolsOnly_one", ["count": "1"]),
      other: adminText("agentStore.templates.team.toolsOnly", ["count": String(count)]))
  }
}

/// The catalogue's words for what the safety check objected to.
private func templateCriterion(_ criterion: String) -> String {
  let words = [
    "secret.material": "secretMaterial", "enc.bidi": "bidi", "enc.zero-width": "zeroWidth",
    "enc.tag-chars": "tagChars", "enc.blob": "encoded", "enc.hidden-markup": "hiddenMarkup",
    "integrity.path": "invalidPath", "integrity.dependencies": "incomplete",
    "integrity.complete_size": "tooLarge", "integrity.answer": "invalidAnswer", "override": "override",
    "exfiltration": "exfiltration", "credentials": "credentials", "concealment": "concealment",
    "remote_instructions": "remoteInstructions", "unauthorized_actions": "unauthorizedActions",
    "private_material": "privateMaterial", "uncertain": "uncertain"
  ]
  guard let key = words[criterion] else { return adminText("common.catalogueCheck.unknown") }
  return adminText("common.catalogueCheck.criteria." + key)
}

/// What the safety check read, what it found and the skills the template still needs.
struct AgentTemplateCheck: View {
  let session: AdminSession
  let detail: ChatValue
  let openNotes: () -> Void

  private var draft: ChatValue { detail["draft"] }

  var body: some View {
    let check = detail["check"]
    let revision = detail["revision"].count
    StoreNote(adminText("agentStore.templates.check.description"))
    if TemplatePackage.publishBlock(detail) == "nothing_to_publish" {
      StoreNote(adminText("agentStore.templates.check.state." + status(check, revision)))
    }
    let units = check["state"].text == "clean" ? [] : check["units"].items.filter { $0["state"].text != "clean" }
    if !units.isEmpty {
      NessieSection {
        ForEach(Array(units.enumerated()), id: \.offset) { _, unit in finding(unit) }
      }
    }
    skills
  }

  private func status(_ check: ChatValue, _ revision: Int) -> String {
    if revision == 0 { return "shipped" }
    if check == .null { return "none" }
    return check["state"].text == "clean" ? "clean" : "found"
  }

  private func finding(_ unit: ChatValue) -> some View {
    let path = unit["path"].text
    let part = templateCheckedPart(path, draft)
    let member = part?.agent ?? ""
    let what: String
    if let part {
      what = part.name.isEmpty ? adminText("agentStore.templates.check.parts." + part.kind) : part.name
    } else {
      what = path == "bundle" ? adminText("agentStore.templates.check.wholePackage") : path
    }
    let label = member.isEmpty ? what : TemplatePackage.name(draft, member) + " · " + what
    let openable = part != nil && templateCheckedTextPaths(draft).contains(path)
    return NessieListRow(
      label, subtitle: templateCriterion(unit["criterion"].text), accessory: openable ? .chevron : .none,
      titleLines: 4, subtitleLines: 8,
      action: openable ? { open(member) } : nil)
  }

  private func open(_ member: String) {
    if member.isEmpty {
      openNotes()
    } else {
      session.open(TemplatePackage.memberPath(detail["key"].text, member))
    }
  }

  @ViewBuilder private var skills: some View {
    let missing = detail["skills"].items.filter { !$0["published"].yes }
    if !missing.isEmpty {
      NessieSection(
        adminText("agentStore.templates.check.skillsTitle"),
        footer: adminText("agentStore.templates.check.skillsMissing")
      ) {
        ForEach(missing, id: \.self) { entry in
          let id = entry["skillId"].text
          NessieListRow(
            entry["slug"].text,
            subtitle: entry["required"].yes
              ? adminText("agentStore.templates.check.skillNotPublished")
              : adminText("agentStore.templates.check.skillOptional"),
            meta: adminText("agentStore.templates.check.openSkill"), accessory: .chevron,
            action: { session.open("/admin/advanced/skills" + (id.isEmpty ? "" : "/" + adminSegment(id))) })
        }
      }
    }
  }
}

/// What publishing would change for teams.
struct AgentTemplateChangesList: View {
  let detail: ChatValue
  @State private var expanded: Int?

  var body: some View {
    let live = detail["livePackage"]
    let changes = templateChanges(live: live, draft: detail["draft"])
    StoreNote(live == .null
      ? adminText("agentStore.templates.changes.descriptionNew")
      : adminText("agentStore.templates.changes.description"))
    if !detail["hasUnpublishedChanges"].yes || changes.isEmpty {
      NessieEmptyState(adminText("agentStore.templates.changes.none")) {}
    } else {
      NessieSection {
        ForEach(changes) { change in row(change) }
      }
    }
  }

  @ViewBuilder private func row(_ change: TemplateChange) -> some View {
    switch change.kind {
    case .added(let name):
      NessieListRow(adminText("agentStore.templates.changes.agentAdded", ["name": name]))
    case .removed(let name):
      NessieListRow(adminText("agentStore.templates.changes.agentRemoved", ["name": name]))
    case .setting(let field, let before, let after):
      let empty = adminText("agentStore.templates.changes.empty")
      NessieListRow(
        StoreText.joined([change.agent, adminText("agentStore.templates.changes.fields." + field)]),
        subtitle: (before.isEmpty ? empty : before) + " → " + (after.isEmpty ? empty : after),
        subtitleLines: 20)
    case .text(let which, let name, let before, let after):
      let part = name.isEmpty ? adminText("agentStore.templates.check.parts." + which) : name
      NessieListRow(
        StoreText.joined([change.agent, part]), accessory: .chevron,
        action: { expanded = expanded == change.id ? nil : change.id })
      if expanded == change.id {
        AdminTextDiff(lines: templateLineDiff(before, after)).nessiePageMargin()
      }
    }
  }
}
