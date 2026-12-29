import NessieUI
import SwiftUI

/// What agents reported about procedures that were hard to find or to use, across this installation.
struct AdvancedToolFeedbackScreen: View {
  static let path = "/api/v1/billing-platform/ops/tool-feedback"
  static let page = "/admin/advanced/tool-feedback"

  let session: AdminSession
  @State private var version = 0
  @State private var typed = ""
  @State private var typedTool = ""
  @State private var query = ""
  @State private var tool = ""
  @State private var status = "all"
  @State private var sort: String
  @State private var page = 1
  @State private var pageSize = 25

  init(session: AdminSession) {
    self.session = session
    _sort = State(initialValue: session.query["similarTo"] == nil ? "newest" : "similarity")
  }

  private var group: String { session.query["similarTo"] ?? "" }

  private var address: String {
    advancedPath(Self.path, [
      ("query", query), ("tool", tool), ("status", status), ("sort", sort), ("similarTo", group),
      ("page", String(page)), ("limit", String(pageSize))
    ])
  }

  static func summary(_ report: ChatValue) -> String {
    let tools = report["tools"].items.map(\.text).joined(separator: ", ")
    return tools + " · " + adminText("toolFeedback." + report["embeddingStatus"].text)
  }

  var body: some View {
    AdminScreen(
      title: adminText("toolFeedback.title"), path: session.route.path, onRefresh: { version += 1 }
    ) {
      AdvancedText(adminText("toolFeedback.description"))
      if !group.isEmpty { similar }
      filters
      AdvancedRead(
        key: address, version: version, failure: adminText("toolFeedback.loadError"),
        load: { try await session.get(address) }, content: { found in reports(found) })
    }
  }

  private var similar: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdvancedRead(
        key: group, version: version, failure: adminText("toolFeedback.loadError"),
        load: { try await session.get(Self.path + "/" + advancedSegment(group))["title"].text },
        content: { title in
          NessieSection { NessieListRow(adminText("toolFeedback.groupOf"), subtitle: title, subtitleLines: 4) }
        })
      AdvancedText(adminText("toolFeedback.groupExplanation"))
      AdvancedButton(adminText("toolFeedback.allReports")) { session.open(Self.page) }
    }
  }

  private var filters: some View {
    let sorts = ["newest", "oldest"] + (query.isEmpty && group.isEmpty ? [] : ["similarity"])
    return VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdvancedInput(
        label: group.isEmpty ? adminText("toolFeedback.search") : adminText("toolFeedback.searchText"),
        text: $typed, placeholder: adminText("toolFeedback.searchPlaceholder"))
      AdvancedInput(
        label: adminText("toolFeedback.tool"), text: $typedTool,
        placeholder: adminText("toolFeedback.toolPlaceholder"), code: true)
      AdvancedButton(adminText("agents.mailbox.searchButton"), icon: .search, action: search)
      AdvancedChoice(
        label: adminText("toolFeedback.indexing"), selection: first($status),
        options: ["all", "indexed", "pending", "failed"].map { NessieOption($0, adminText("toolFeedback." + $0)) })
      AdvancedChoice(
        label: adminText("toolFeedback.sort"), selection: first($sort),
        options: sorts.map { NessieOption($0, adminText("toolFeedback." + $0)) })
    }
  }

  /// Another filter is another list, so it starts at its first page.
  private func first(_ value: Binding<String>) -> Binding<String> {
    Binding(get: { value.wrappedValue }, set: {
      value.wrappedValue = $0
      page = 1
    })
  }

  private func search() {
    let phrase = String(typed.advancedTrimmed.prefix(500))
    if group.isEmpty && query.isEmpty != phrase.isEmpty {
      sort = phrase.isEmpty ? "newest" : "similarity"
    }
    query = phrase
    tool = String(typedTool.advancedTrimmed.prefix(100))
    page = 1
  }

  @ViewBuilder private func reports(_ found: ChatValue) -> some View {
    let rows = found["reports"].items
    let total = Int(found["total"].advancedNumber ?? 0)
    let filtered = !query.isEmpty || !tool.isEmpty || status != "all" || !group.isEmpty
    if !found["semanticAvailable"].yes, !query.isEmpty || !group.isEmpty || sort == "similarity" {
      AdvancedNotice(adminText("toolFeedback.semanticUnavailable"), tone: .warning)
    }
    if rows.isEmpty {
      NessieEmptyState(filtered ? adminText("toolFeedback.emptyFiltered") : adminText("toolFeedback.empty"))
    } else {
      NessieSection(footer: adminText("toolFeedback.indexingExplanation")) {
        ForEach(rows, id: \.id) { row($0) }
      }
      AdminPager(
        page: page, pageCount: max(1, (total + pageSize - 1) / pageSize), total: total, pageSize: pageSize,
        onPage: { page = $0 },
        onPageSize: {
          pageSize = $0
          page = 1
        })
    }
  }

  private func row(_ report: ChatValue) -> some View {
    var parts = [Self.summary(report)]
    if let match = report["similarity"].advancedNumber {
      parts.append(adminText("toolFeedback.match") + " " + AdvancedCopy.number(match, digits: 2))
    }
    return NessieListRow(
      report["title"].text, subtitle: parts.joined(separator: " · "),
      meta: AdvancedCopy.day(report["createdAt"].text), accessory: .chevron, subtitleLines: 3
    ) { session.open(Self.page + "/" + advancedSegment(report.id)) }
  }
}

/// One report, whole, and where it came from. The ids are for finding the run, so they can be copied.
struct AdvancedFeedbackReport: View {
  let session: AdminSession
  let id: String
  @State private var version = 0

  var body: some View {
    AdminScreen(
      title: adminText("toolFeedback.report"), path: session.route.path, onRefresh: { version += 1 }
    ) {
      AdvancedRead(
        key: id, version: version, failure: adminText("toolFeedback.loadError"),
        load: { try await session.get(AdvancedToolFeedbackScreen.path + "/" + advancedSegment(id)) },
        content: { report in
          NessieSection {
            NessieListRow(
              report["title"].text, subtitle: AdvancedToolFeedbackScreen.summary(report), titleLines: 8,
              subtitleLines: 4)
          }
          if report["embeddingStatus"].text == "indexed" {
            AdvancedButton(adminText("toolFeedback.showGroup"), variant: .primary) {
              session.open(advancedPath(AdvancedToolFeedbackScreen.page, [("similarTo", id), ("sort", "similarity")]))
            }
          }
          ForEach(["expected", "discovered", "effort", "suggestedFix"], id: \.self) { part in
            if let words = report[part].text.advancedFilled {
              NessieSectionHeader(adminText("toolFeedback." + part))
              AdvancedText(words, style: .body, role: .ink)
            }
          }
          source(report)
        })
    }
  }

  private func source(_ report: ChatValue) -> some View {
    let ids = ["teamId", "userId", "agentId", "runId", "voiceSessionId", "organizationId"]
      .filter { $0 != "voiceSessionId" || !report[$0].text.isEmpty }
    return VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSectionHeader(adminText("toolFeedback.provenance"))
      AdvancedText(adminText("toolFeedback.provenanceExplanation"))
      ForEach(ids, id: \.self) { name in
        if let value = report[name].text.advancedFilled {
          AdvancedCopyField(label: adminText("toolFeedback." + name), value: value)
        } else {
          NessieSection {
            NessieValueRow(adminText("toolFeedback." + name), value: absent(name))
          }
        }
      }
    }
  }

  private func absent(_ name: String) -> String {
    switch name {
    case "userId": return adminText("toolFeedback.noRequester")
    case "teamId": return adminText("toolFeedback.noTeam")
    default: return adminText("toolFeedback.notApplicable")
    }
  }
}
