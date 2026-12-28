import NessieUI
import SwiftUI
import UIKit

/// The listing's trust mark in full: public versions say "Reviewed" only once a person has read them.
private func storeDetailTrust(_ listing: ChatValue) -> String {
  switch listing["audience"].text {
  case "global":
    return listing["checks"]["reviewedAt"].text.isEmpty
      ? adminText("agentStore.trust.pendingFull") : adminText("agentStore.trust.reviewedFull")
  case "organization": return adminText("agentStore.trust.organization")
  case "team": return adminText("agentStore.trust.team")
  default: return adminText("agentStore.trust.notListed")
  }
}

/// The sentence for one finding, in the voice of whoever is reading it.
func storeFindingSentence(_ detector: String, _ voice: String, _ match: String = "") -> String {
  var key = detector.replacingOccurrences(of: ".", with: "_").replacingOccurrences(of: "-", with: "_")
  if key == "private_identifier" || key == "private_possible" { key += "_" + voice }
  return adminText("agentStore.finding." + key, ["match": match])
}

private func storeItemGroup(_ item: ChatValue) -> String {
  switch item["kind"].text {
  case "identity", "working_rules": return "instructions"
  case "memory": return "learned"
  case "document": return "documents"
  case "checklist": return "checklists"
  case "schedule": return "schedules"
  default: return "listing"
  }
}

private func storeGroupLabel(_ group: String) -> String {
  switch group {
  case "instructions": return adminText("agentStore.listing.groupInstructions")
  case "documents": return adminText("agentStore.listing.groupDocuments")
  case "learned": return adminText("agentStore.listing.groupLearned")
  case "checklists": return adminText("agentStore.listing.groupChecklists")
  case "schedules": return adminText("agentStore.listing.groupSchedules")
  default: return adminText("agentStore.publish.groupListing")
  }
}

private func storeItemDetail(_ item: ChatValue) -> String {
  switch item["kind"].text {
  case "identity": return adminText("agentStore.listing.kindIdentity")
  case "working_rules": return adminText("agentStore.listing.kindWorkingRules")
  case "document":
    let role: String
    switch item["documentRole"].text {
    case "knowledge": role = adminText("agentStore.listing.roleKnowledge")
    case "procedure": role = adminText("agentStore.listing.roleProcedure")
    case "template": role = adminText("agentStore.listing.roleTemplate")
    case "example": role = adminText("agentStore.listing.roleExample")
    case "experience": role = adminText("agentStore.listing.roleExperience")
    default: role = ""
    }
    return StoreText.joined([role, item["folder"].text])
  default: return ""
  }
}

private func storeLearnedSection(_ item: ChatValue) -> String {
  switch item["memoryKind"].text {
  case "example", "template": return "examples"
  case "experience": return "lessons"
  default: return "procedures"
  }
}

/// Name, role, what it does and who has checked it.
struct StoreListingHeader: View {
  let session: AdminSession
  let listing: ChatValue
  var showTrust = true

  var body: some View {
    let description = listing["description"].text
    NessieSection {
      StorePortraitRow(
        api: session.api, name: listing["name"].text, picture: listing["avatarUrl"].text,
        subtitle: StoreText.joined(
          [listing["role"].text, description.isEmpty ? listing["summary"].text : description], "\n"))
      if showTrust { NessieListRow(storeDetailTrust(listing), leading: .icon(.check, tone: .info)) }
    }
  }
}

private struct StoreComesRow: Identifiable {
  let id: String
  let label: String
  let help: String?
  let count: Int
  let group: String
}

/// What the agent comes with and what it asks for.
struct StoreAboutSection: View {
  let session: AdminSession
  let listing: ChatValue
  let showGroup: (String) -> Void

  private var rows: [StoreComesRow] {
    let counts = listing["counts"]
    var rows = [StoreComesRow(
      id: "instructions", label: adminText("agentStore.listing.comesInstructions"),
      help: adminText("agentStore.listing.comesInstructionsHelp"), count: 0, group: "instructions")]
    let kinds: [(String, String, String)] = [
      ("documents", adminText("agentStore.listing.comesDocuments"), "documents"),
      ("procedures", adminText("agentStore.listing.comesProcedures"), "learned"),
      ("examples", adminText("agentStore.listing.comesExamples"), "learned"),
      ("lessons", adminText("agentStore.listing.comesLessons"), "learned"),
      ("checklists", adminText("agentStore.listing.comesChecklists"), "checklists"),
      ("schedules", adminText("agentStore.listing.comesSchedules"), "schedules")
    ]
    for (id, label, group) in kinds where counts[id].count > 0 {
      let help = id == "schedules" ? adminText("agentStore.listing.comesSchedulesHelp") : nil
      rows.append(StoreComesRow(id: id, label: label, help: help, count: counts[id].count, group: group))
    }
    return rows
  }

  var body: some View {
    NessieSection(adminText("agentStore.listing.comesWith")) {
      ForEach(rows) { row in
        NessieListRow(
          row.label, subtitle: row.help, meta: row.count > 0 ? String(row.count) : nil, accessory: .chevron,
          subtitleLines: 4, action: { showGroup(row.group) })
      }
    }
    if listing["worksWithTeam"].yes {
      StoreNote(adminText("agentStore.listing.worksWithTeam"))
    }
    needs
    model
  }

  @ViewBuilder private var needs: some View {
    let apps = listing["needs"]["apps"].items
    let grants = listing["needs"]["grants"].items.map(\.text)
    NessieSection(
      adminText("agentStore.listing.asksFor"),
      footer: grants.isEmpty ? nil : adminText("agentStore.listing.grantsHelp")
    ) {
      if apps.isEmpty && grants.isEmpty {
        NessieListRow(adminText("agentStore.listing.asksNothing"))
      }
      ForEach(apps, id: \.self) { app in appRow(app) }
      ForEach(grants, id: \.self) { grant in NessieListRow(adminText("agentStore.grant." + grant)) }
    }
  }

  private func appRow(_ app: ChatValue) -> some View {
    let state: String
    switch app["state"].text {
    case "connected": state = adminText("agentStore.listing.appConnected")
    case "connectable": state = adminText("agentStore.listing.appConnectable")
    default: state = adminText("agentStore.listing.appUnavailable")
    }
    let slug = app["appSlug"].text
    return NessieListRow(
      app["name"].text, subtitle: state, accessory: slug.isEmpty ? .none : .chevron, subtitleLines: 3,
      action: slug.isEmpty ? nil : { session.open("/admin/apps/" + adminSegment(slug)) })
  }

  @ViewBuilder private var model: some View {
    let hint = listing["modelHint"]
    if hint != .null {
      let tier = hint["tier"].text
      let name = hint["displayName"].text
      let level = tier.isEmpty ? "" : adminText("modelTiers.tiers." + tier + ".name")
      let text = listing["publishedAt"].text.isEmpty
        ? StoreText.joined([name, level])
        : level.isEmpty
          ? adminText("agentStore.listing.modelHint", ["model": name])
          : adminText("agentStore.listing.modelHintTier", ["model": name, "tier": level])
      NessieSection {
        NessieListRow(adminText("agentStore.listing.model"), subtitle: text, subtitleLines: 4)
      }
    }
  }
}

/// Every item a version carries, grouped; the chosen group leads.
struct StoreInsideSection: View {
  let items: [ChatValue]
  let group: String
  var mark: (ChatValue) -> String? = { _ in nil }
  let show: (ChatValue) -> Void

  private var groups: [String] {
    let order = ["listing", "instructions", "documents", "learned", "checklists", "schedules"]
    let present = order.filter { name in items.contains { storeItemGroup($0) == name } }
    return present.filter { $0 == group } + present.filter { $0 != group }
  }

  var body: some View {
    if items.isEmpty {
      NessieEmptyState(adminText("agentStore.listing.insideEmpty")) {}
    }
    ForEach(groups, id: \.self) { name in
      let rows = items.filter { storeItemGroup($0) == name }
      if name == "learned" {
        ForEach(["procedures", "examples", "lessons"], id: \.self) { section in
          let learned = rows.filter { storeLearnedSection($0) == section }
          if !learned.isEmpty {
            NessieSection(storeGroupLabel(name) + " · " + sectionLabel(section)) {
              ForEach(learned, id: \.id) { item in entry(item) }
            }
          }
        }
      } else {
        NessieSection(storeGroupLabel(name)) {
          ForEach(rows, id: \.id) { item in entry(item) }
        }
      }
    }
  }

  private func sectionLabel(_ section: String) -> String {
    switch section {
    case "examples": return adminText("agentStore.listing.learnedExamples")
    case "lessons": return adminText("agentStore.listing.learnedLessons")
    default: return adminText("agentStore.listing.learnedProcedures")
    }
  }

  private func entry(_ item: ChatValue) -> some View {
    let detail = storeItemDetail(item)
    return NessieListRow(
      item["title"].text, subtitle: detail.isEmpty ? nil : detail, meta: mark(item), accessory: .chevron,
      action: { show(item) })
  }
}

/// What was checked, by whom, and what the publisher chose to keep.
struct StoreChecksSection: View {
  let listing: ChatValue
  var reviewOutcome: String?
  let showItem: (String, String) -> Void
  let showInstructions: () -> Void

  var body: some View {
    let checks = listing["checks"]
    let checked = checks["checkedAt"].text
    let reviewed = checks["reviewedAt"].text
    let lines = [
      adminText("agentStore.listing.checkHidden"), adminText("agentStore.listing.checkSecrets"),
      adminText("agentStore.listing.checkLinks"), adminText("agentStore.listing.checkNames"),
      adminText("agentStore.listing.checkInstaller"), adminText("agentStore.listing.checkIntent")
    ]
    NessieSection {
      NessieListRow(
        checked.isEmpty ? adminText("agentStore.listing.notChecked")
          : adminText("agentStore.listing.checkedOn", ["date": StoreText.date(checked)]),
        subtitle: lines.joined(separator: "\n"), subtitleLines: 20)
      if !reviewed.isEmpty {
        NessieListRow(adminText("agentStore.listing.reviewedOn", ["date": StoreText.date(reviewed)]), titleLines: 4)
      } else if listing["audience"].text == "global" {
        NessieListRow(reviewOutcome ?? adminText("agentStore.trust.pendingFull"), titleLines: 4)
      } else {
        NessieListRow(
          listing["audience"].text == "team"
            ? adminText("agentStore.listing.notReviewedTeam")
            : adminText("agentStore.listing.notReviewedOrganization"),
          titleLines: 4)
      }
    }
    let kept = checks["kept"].items
    if !kept.isEmpty {
      NessieSection(StoreText.adminPlural("agentStore.listing.kept", kept.count)) {
        ForEach(Array(kept.enumerated()), id: \.offset) { _, entry in
          NessieListRow(
            entry["itemTitle"].text,
            subtitle: storeFindingSentence(entry["detector"].text, "reader"), accessory: .chevron,
            subtitleLines: 4, action: { showItem(entry["itemId"].text, entry["itemTitle"].text) })
        }
      }
    }
    StoreBlock {
      NessieNotice(adminText("agentStore.listing.notGuarantee"), tone: .warning) {}
      NessieLink(adminText("agentStore.listing.readInstructions"), action: showInstructions)
    }
  }
}

/// A text exactly as it was written, with a way to copy it.
struct StoreCodeText: View {
  let text: String
  @State private var copied = false

  var body: some View {
    StoreBlock {
      NessieCodeBlock(text)
      NessieButton(
        copied ? adminText("common.copied") : adminText("common.copy"), icon: copied ? .check : .copy, size: .compact
      ) {
        UIPasteboard.general.string = text
        copied = true
      }
    }
  }
}
