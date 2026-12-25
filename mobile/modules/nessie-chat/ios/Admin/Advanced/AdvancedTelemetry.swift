import NessieUI
import SwiftUI

/// Numbers of the usage pages, written the way a person reads them.
enum AdvancedUsage {
  static func amount(_ value: ChatValue) -> String { AdvancedCopy.number(value.advancedNumber ?? 0) }
  static func cost(_ value: ChatValue) -> String { AdvancedCopy.money(value.advancedNumber ?? 0) }

  /// How many of something, in words. `key` names the plural forms.
  static func counted(_ key: String, _ value: ChatValue) -> String {
    let count = value.advancedNumber ?? 0
    return AdvancedCopy.adminCount(key, Int(min(count, 1e15)), ["formattedCount": AdvancedCopy.number(count)])
  }

  /// A cost nobody can work out because no model in it has a price is said, not shown as zero.
  static func estimate(_ row: ChatValue) -> String {
    let unpriced = row["unpricedTokens"].advancedNumber ?? 0
    if unpriced > 0, unpriced >= row["totalTokens"].advancedNumber ?? 0 {
      return adminText("opsBudget.presentation.noPrice")
    }
    return cost(row["estimatedCost"])
  }

  static func bytes(_ raw: ChatValue) -> String {
    var value = max(0, raw.advancedNumber ?? 0)
    var units = ["B", "KB", "MB", "GB", "TB"]
    var digits = 0
    while value >= 1_024, units.count > 1 {
      value /= 1_024
      units.removeFirst()
      digits = value >= 10 ? 1 : 2
    }
    return AdvancedCopy.number(value, digits: digits) + " " + adminText("opsBudget.presentation.units." + units[0])
  }
}

/// What running Nessie used and what that is estimated to cost. Internal numbers, not what a customer pays.
struct AdvancedTelemetryScreen: View {
  static let path = "/api/v1/billing-platform/ledger/"

  let session: AdminSession
  @State private var version = 0

  var body: some View {
    AdminScreen(
      title: adminText("operations.telemetry.title"), path: session.route.path, onRefresh: { version += 1 }
    ) {
      AdvancedTokenUsage(session: session, version: version)
      AdvancedOutcomeUsage(session: session, version: version)
      AdvancedFileUsage(session: session, version: version)
      AdvancedConnectorUsage(session: session, version: version)
    }
  }
}

private struct AdvancedTokenUsage: View {
  let session: AdminSession
  let version: Int
  @State private var by = "model"

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSectionHeader(adminText("operations.telemetry.details.tokens"))
      AdvancedChoice(
        label: adminText("operations.telemetry.details.breakTokensBy"), selection: $by,
        options: [
          NessieOption("model", adminText("operations.telemetry.details.group.model")),
          NessieOption("provider", adminText("operations.telemetry.details.group.provider")),
          NessieOption("channelId", adminText("operations.telemetry.details.group.conversation")),
          NessieOption("runId", adminText("operations.telemetry.details.group.run"))
        ])
      AdvancedRead(
        key: by, version: version, failure: adminText("operations.telemetry.tokenLoadFailed"),
        load: { try await session.get(AdvancedTelemetryScreen.path + "tokens/summary?groupBy=" + by) },
        content: { found in
          totals(found)
          AdvancedMonth(session: session, version: version)
          rows(found["breakdowns"].items)
        })
    }
  }

  private func spent(_ input: ChatValue, _ output: ChatValue) -> String {
    adminText("operations.telemetry.inputOutput", [
      "input": AdvancedUsage.amount(input), "output": AdvancedUsage.amount(output)
    ])
  }

  private func totals(_ found: ChatValue) -> some View {
    let unpriced = (found["totalUnpricedTokens"].advancedNumber ?? 0) > 0
    return NessieStatGrid {
      NessieStatTile(
        adminText("operations.telemetry.details.tokens"), value: AdvancedUsage.amount(found["totalTokens"]),
        caption: spent(found["totalInputTokens"], found["totalOutputTokens"]))
      NessieStatTile(
        adminText("operations.telemetry.estimatedCost"), value: AdvancedUsage.cost(found["totalEstimatedCost"]),
        caption: unpriced
          ? AdvancedUsage.counted("operations.telemetry.details.unpricedTokens", found["totalUnpricedTokens"]) : nil,
        tone: unpriced ? .warning : .neutral)
    }
    .nessiePageMargin()
  }

  @ViewBuilder private func rows(_ rows: [ChatValue]) -> some View {
    if rows.isEmpty {
      NessieEmptyState(adminText("operations.telemetry.details.noTokens"))
    } else {
      AdvancedPages(rows, id: { $0["key"].text }) { row in
        NessieListRow(
          row["key"].text,
          subtitle: AdvancedUsage.counted("operations.telemetry.details.tokenCount", row["totalTokens"]) + " · "
            + spent(row["inputTokens"], row["outputTokens"]),
          meta: AdvancedUsage.estimate(row))
      }
    }
  }
}

private struct AdvancedMonth: View {
  let session: AdminSession
  let version: Int

  var body: some View {
    AdvancedRead(
      key: "month", version: version, failure: adminText("operations.telemetry.tokenLoadFailed"),
      load: { try await session.get(AdvancedTelemetryScreen.path + "tokens/monthly-estimate") },
      content: { month in
        NessieSection {
          NessieListRow(
            adminText("operations.telemetry.details.estimatedMonth"),
            subtitle: adminText("operations.telemetry.dayOf", [
              "day": AdvancedUsage.amount(month["daysElapsed"]), "total": AdvancedUsage.amount(month["daysInMonth"])
            ]),
            meta: AdvancedUsage.cost(month["projectedMonthlyCost"]))
        }
      })
  }
}

private struct AdvancedOutcomeUsage: View {
  let session: AdminSession
  let version: Int

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSectionHeader(adminText("operations.telemetry.spendByOutcome"))
      AdvancedText(adminText("operations.telemetry.details.outcomeDescription"))
      AdvancedRead(
        key: "outcomes", version: version, failure: adminText("operations.telemetry.details.outcomeError"),
        load: { try await session.get(AdvancedTelemetryScreen.path + "tokens/by-outcome")["outcomes"].items },
        content: { outcomes in
          if outcomes.isEmpty {
            NessieEmptyState(adminText("operations.telemetry.details.noRuns"))
          } else {
            NessieSection { ForEach(outcomes, id: \.self) { row($0) } }
          }
        })
    }
  }

  private func row(_ row: ChatValue) -> some View {
    NessieListRow(
      name(row["outcome"].text),
      subtitle: AdvancedUsage.counted("operations.telemetry.details.runsCount", row["runCount"]) + " · "
        + AdvancedUsage.counted("operations.telemetry.details.tokenCount", row["totalTokens"]),
      meta: AdvancedUsage.cost(row["estimatedCost"]))
  }

  private func name(_ outcome: String) -> String {
    switch outcome {
    case "cancelled": return adminText("operations.telemetry.outcome.cancelled")
    case "completed": return adminText("operations.telemetry.outcome.completed")
    case "failed": return adminText("operations.telemetry.outcome.failed")
    case "running": return adminText("operations.telemetry.details.outcomeStillRunning")
    case "unknown": return adminText("operations.telemetry.details.outcomeNoRun")
    default: return outcome
    }
  }
}

private struct AdvancedFileUsage: View {
  let session: AdminSession
  let version: Int

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSectionHeader(adminText("operations.telemetry.details.files"))
      AdvancedRead(
        key: "files", version: version, failure: adminText("operations.telemetry.fileLoadFailed"),
        load: { try await session.get(AdvancedTelemetryScreen.path + "files/summary") },
        content: { found in
          NessieSection {
            NessieListRow(
              adminText("operations.telemetry.stored"),
              subtitle: AdvancedUsage.counted(
                "operations.telemetry.details.fileCount", found["currentAttachmentCount"]),
              meta: AdvancedUsage.bytes(found["currentStoredBytes"]))
            NessieListRow(
              adminText("operations.telemetry.uploaded"), meta: AdvancedUsage.bytes(found["uploadBytes"]))
            NessieListRow(
              adminText("operations.telemetry.downloaded"), meta: AdvancedUsage.bytes(found["downloadBytes"]))
            NessieListRow(
              adminText("operations.telemetry.transfers"),
              subtitle: AdvancedUsage.counted(
                "operations.telemetry.details.transferCount", found["totalTransferEvents"]),
              meta: AdvancedUsage.bytes(found["totalTransferBytes"]))
          }
          let kinds = found["breakdowns"].items
          if !kinds.isEmpty { NessieSection { ForEach(kinds, id: \.self) { kind($0) } } }
        })
    }
  }

  private func kind(_ row: ChatValue) -> some View {
    let name = row["key"].text
    let title = name == "download" ? adminText("operations.telemetry.details.downloads")
      : name == "upload" ? adminText("operations.telemetry.details.uploads") : name
    return NessieListRow(
      title,
      subtitle: adminText("operations.telemetry.details.events") + " · " + AdvancedUsage.amount(row["events"]),
      meta: AdvancedUsage.bytes(row["bytes"]))
  }
}

private struct AdvancedConnectorUsage: View {
  let session: AdminSession
  let version: Int
  @State private var by = "connectorType"

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSectionHeader(adminText("operations.telemetry.details.connections"))
      AdvancedText(adminText("operations.telemetry.details.connectorDescription"))
      AdvancedChoice(
        label: adminText("operations.telemetry.details.breakConnectionsBy"), selection: $by,
        options: [
          NessieOption("connectorType", adminText("operations.telemetry.details.group.kind")),
          NessieOption("agentId", adminText("operations.telemetry.details.group.agent")),
          NessieOption("channelId", adminText("operations.telemetry.details.group.conversation")),
          NessieOption("connectorId", adminText("operations.telemetry.details.group.connection")),
          NessieOption("operation", adminText("operations.telemetry.details.group.operation"))
        ])
      AdvancedRead(
        key: by, version: version, failure: adminText("operations.telemetry.connectorLoadFailed"),
        load: { try await session.get(AdvancedTelemetryScreen.path + "connectors/summary?groupBy=" + by) },
        content: { found in
          NessieStatGrid {
            NessieStatTile(
              adminText("operations.telemetry.details.calls"), value: AdvancedUsage.amount(found["totalCalls"]))
            NessieStatTile(
              adminText("operations.telemetry.estimatedCost"), value: AdvancedUsage.cost(found["totalCost"]))
          }
          .nessiePageMargin()
          rows(found["breakdowns"].items)
        })
    }
  }

  @ViewBuilder private func rows(_ rows: [ChatValue]) -> some View {
    if rows.isEmpty {
      NessieEmptyState(adminText("operations.telemetry.details.noCalls"))
    } else {
      AdvancedPages(rows, id: { $0["key"].text }) { row in
        NessieListRow(
          row["key"].text, subtitle: AdvancedUsage.counted("operations.telemetry.details.callCount", row["calls"]),
          meta: AdvancedUsage.cost(row["cost"]))
      }
    }
  }
}
