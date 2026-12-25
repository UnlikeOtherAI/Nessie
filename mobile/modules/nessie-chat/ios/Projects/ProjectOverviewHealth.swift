import NessieUI
import SwiftUI

/// The software signals a project is missing. Each says where to fix it, or can be marked "Not needed".
struct ProjectQualitySection: View {
  @ObservedObject var writer: ProjectWriter
  let readiness: ChatValue
  let navigate: (String) -> Void

  private var missing: [ChatValue] {
    guard readiness["isSoftwareProject"].yes else { return [] }
    return readiness["checks"].items.filter { $0["status"].text == "missing" && $0["id"].text != "project_brief" }
  }

  private var canManage: Bool { readiness["canManage"].yes }

  var body: some View {
    if !missing.isEmpty {
      NessieSectionHeader(projectsText("qualityReadiness.title"), count: missing.count)
      Text(projectsText("qualityReadiness.subtitle")).nessieText(.footnote, .inkMuted).nessiePageMargin()
      ForEach(missing, id: \.self) { check in card(check) }
      if canManage {
        NessieSection {
          NessieListRow(projectsText("qualityReadiness.manage"), accessory: .chevron) {
            navigate(ProjectsRoute.project(writer.projectID, tab: "settings"))
          }
          NessieListRow(projectsText("qualityReadiness.notSoftwareProject")) {
            Task { await update(["hidden": true]) }
          }
        }
      }
    }
  }

  private func card(_ check: ChatValue) -> some View {
    let id = check["id"].text
    let words = "qualityReadiness.items." + id
    return NessieCard {
      NessieCardHeader(projectsText(words + ".title"))
      Text(projectsText(words + ".description"))
        .nessieText(.body, .inkMuted)
        .fixedSize(horizontal: false, vertical: true)
      NessieButtonRow {
        NessieButton(projectsText(words + ".action"), variant: .secondary, size: .compact) {
          navigate(check["actionHref"].text)
        }
        if canManage {
          NessieButton(projectsText("qualityReadiness.notNeeded"), variant: .plain, size: .compact) {
            Task { await update(["dismissCheckId": id]) }
          }
        }
      }
      .disabled(writer.busy)
    }
    .nessiePageMargin()
  }

  private func update(_ body: [String: Any]) async {
    await writer.change(projectsText("qualityReadiness.updateFailed")) {
      _ = try await writer.api.get(writer.path + "/quality-readiness", "PUT", body)
    }
  }
}

/// What is running or waiting, what customers and production are pressing on, and mistakes that came back.
struct ProjectSignalsSections: View {
  @ObservedObject var writer: ProjectWriter
  let readiness: ChatValue
  let navigate: (String) -> Void

  var body: some View {
    let pulse = readiness["engineeringPulse"].items
    if !pulse.isEmpty {
      NessieSection(projectsText("operationalSignals.pulse.title")) {
        ForEach(pulse, id: \.id) { item in
          NessieListRow(
            item["title"].text, subtitle: projectsDetails(pulseLabel(item), item["model"].text),
            leading: .dot(pulseTone(item)), accessory: .chevron
          ) { navigate(item["href"].text) }
        }
      }
    }
    let pressure = readiness["pressure"].items
    if !pressure.isEmpty {
      NessieSection(projectsText("operationalSignals.pressure.title")) {
        ForEach(pressure, id: \.id) { item in
          NessieListRow(
            item["title"].text, subtitle: projectsText("operationalSignals.pressure.kinds." + item["kind"].text),
            leading: .dot(item["kind"].text == "sentry_crash" ? .danger : .warning), accessory: .chevron
          ) { navigate(item["href"].text) }
        }
      }
    }
    let corrections = readiness["regressedCorrections"].items
    if !corrections.isEmpty {
      NessieSectionHeader(projectsText("operationalSignals.corrections.title"), count: corrections.count)
      ForEach(corrections, id: \.id) { item in correction(item) }
    }
  }

  private func sessionIsWaiting(_ item: ChatValue) -> Bool {
    ["waiting", "approval", "input", "question", "secret", "paused"].contains(item["state"].text)
  }

  private func pulseLabel(_ item: ChatValue) -> String {
    let kind = item["kind"].text
    guard kind == "coding_session" else { return projectsText("operationalSignals.pulse.kinds." + kind) }
    if sessionIsWaiting(item) { return projectsText("operationalSignals.pulse.sessionStates.waiting") }
    switch item["state"].text {
    case "starting": return projectsText("operationalSignals.pulse.sessionStates.starting")
    case "unknown": return projectsText("operationalSignals.pulse.sessionStates.active")
    default: return projectsText("operationalSignals.pulse.kinds.coding_session")
    }
  }

  private func pulseTone(_ item: ChatValue) -> NessieTone {
    if item["kind"].text == "failed_verification" { return .danger }
    return item["kind"].text == "coding_session" && !sessionIsWaiting(item) ? .accent : .warning
  }

  private func correction(_ item: ChatValue) -> some View {
    NessieCard {
      NessieCardHeader(item["rule"].text)
      Text(projectsDetails(
        projectsCount("operationalSignals.corrections.recurred", item["recurrenceCount"].count),
        item["lastNotes"].text))
        .nessieText(.footnote, .inkMuted)
      NessieButtonRow {
        if readiness["canManage"].yes {
          NessieButton(projectsText("operationalSignals.corrections.markKept"), variant: .secondary, size: .compact) {
            Task { await resolve(item.id, "kept") }
          }
          NessieButton(projectsText("operationalSignals.corrections.retire"), variant: .plain, size: .compact) {
            Task { await resolve(item.id, "retire") }
          }
        } else {
          NessieButton(projectsText("operationalSignals.corrections.review"), variant: .plain, size: .compact) {
            navigate(item["href"].text)
          }
        }
      }
      .disabled(writer.busy)
    }
    .nessiePageMargin()
  }

  private func resolve(_ id: String, _ action: String) async {
    await writer.change(projectsText("operationalSignals.corrections.actionError")) {
      _ = try await writer.api.get(
        writer.path + "/corrections/" + ClientsLink.segment(id), "POST", ["action": action])
    }
  }
}
