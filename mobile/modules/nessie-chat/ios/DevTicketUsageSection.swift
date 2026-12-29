import NessieUI
import SwiftUI

/// What a ticket used, split between Nessie's own agents (showing whether Nessie
/// bills the customer or a personal/local plan paid) and external coding harnesses
/// (T3 Code sessions and their delegated subagents, not billed by Nessie).
struct DevTicketUsage: View {
  let usage: ChatValue

  private static let knownProviders: Set<String> = [
    "codex", "claudeAgent", "antigravity", "opencode", "gemini", "cursor",
  ]

  var body: some View {
    if usage != .null {
      let agentRows = usage["agentRows"].items
      let harnessRows = usage["rows"].items
      Section {
        if !agentRows.isEmpty {
          DevNote(text: devText("ticket.usage.nessie.title") + " · " + devText("ticket.usage.nessie.description"))
          ForEach(agentRows, id: \.self) { row in
            NessieListRow(
              row["model"].text.isEmpty ? devText("ticket.usage.unknownModel") : row["model"].text,
              subtitle: agentDetails(row), titleLines: 3, subtitleLines: 6)
          }
        }
        if !harnessRows.isEmpty || agentRows.isEmpty {
          DevNote(text: devText("ticket.usage.harnesses.title") + " · " + devText("ticket.usage.harnesses.description"))
          if harnessRows.isEmpty { Text(devText("ticket.usage.none")) }
          ForEach(harnessRows, id: \.self) { row in
            NessieListRow(harnessTitle(row), subtitle: harnessDetails(row), titleLines: 3, subtitleLines: 6)
          }
          if usage["missingRuns"].count > 0 {
            DevNote(text: devText("ticket.usage.missing", ["amount": String(usage["missingRuns"].count)]))
          }
        }
      } header: {
        Text(devText("ticket.usage.title"))
      } footer: {
        Text(devText("ticket.usage.description"))
      }
    }
  }

  private func providerLabel(_ raw: String) -> String {
    guard !raw.isEmpty else { return "" }
    return Self.knownProviders.contains(raw) ? devWord("ticket.usage.provider", raw) : raw
  }

  private func agentDetails(_ row: ChatValue) -> String {
    let header = [
      devWord("ticket.usage.nessie.billing", row["billing"].text),
      row["provider"].text,
      devText("ticket.usage.nessie.calls", ["amount": String(row["calls"].count)]),
    ].filter { !$0.isEmpty }
    let tokens = [("input", "inputTokens"), ("cached", "cacheReadTokens"), ("output", "outputTokens")].map { line in
      devText("ticket.usage.line." + line.0, ["amount": amount(row[line.1], incomplete: false)])
    }
    return header.joined(separator: " · ") + "\n" + tokens.joined(separator: " · ")
  }

  private func harnessTitle(_ row: ChatValue) -> String {
    let models = row["models"].items.map(\.text).joined(separator: ", ")
    let effort = row["effort"].text
    return [models.isEmpty ? devText("ticket.usage.unknownModel") : models, effort]
      .filter { !$0.isEmpty }.joined(separator: " · ")
  }

  private func harnessDetails(_ row: ChatValue) -> String {
    let runs = ["failed": row["failedRuns"].count, "restarts": row["restarts"].count]
    let work = [
      devWord("sessionRole", row["role"].text),
      providerLabel(row["provider"].text),
      devText("ticket.usage.runs", ["amount": String(row["runs"].count)]),
    ].filter { !$0.isEmpty } + ["failed", "restarts"].compactMap { key in
      guard let count = runs[key], count > 0 else { return nil }
      return devText("ticket.usage." + key, ["amount": String(count)])
    }
    let incomplete = row["incompleteRuns"].count > 0
    let tokens = [("input", "inputTokens"), ("cached", "cacheReadTokens"), ("output", "outputTokens")].map { line in
      devText("ticket.usage.line." + line.0, ["amount": amount(row[line.1], incomplete: incomplete)])
    }
    return work.joined(separator: " · ") + "\n" + tokens.joined(separator: " · ")
  }

  private func amount(_ value: ChatValue, incomplete: Bool) -> String {
    guard value != .null else { return devText("ticket.usage.notReported") }
    let compact = value.count.formatted(
      .number.notation(.compactName).precision(.fractionLength(0...1)).locale(chatLocale()))
    return incomplete ? devText("ticket.usage.atLeast", ["amount": compact]) : compact
  }
}
