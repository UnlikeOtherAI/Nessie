import NessieUI
import SwiftUI

/// The add and edit sheet's content: pick a kind, then its title, source and columns.
struct DashboardWidgetForm: View {
  @ObservedObject var draft: DashboardWidgetDraft
  let api: ChatAPI
  /// Nil when the project is archived.
  let openDesigner: (() -> Void)?
  let openApps: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if draft.sources == nil {
        if draft.sourcesFailed {
          NessieNotice(dashboardsText("couldNotAdd"), tone: .danger)
          NessieButton(dashboardsText("retry")) { Task { await draft.readSources(api) } }
        } else {
          NessieSpinner(dashboardsText("loading"))
        }
      } else if draft.sources?.isEmpty == true {
        noSources
      } else if draft.kind == nil {
        kinds
      } else {
        fields
      }
    }
    .nessiePageMargin()
    .task { await draft.readSources(api) }
  }

  @ViewBuilder private var noSources: some View {
    Text(dashboardsText("noSourcesTitle")).nessieText(.labelStrong, .ink)
    Text(dashboardsText("noSourcesBody")).nessieText(.footnote, .inkMuted)
    if let openDesigner { NessieButton(dashboardsText("openDesigner"), variant: .primary, action: openDesigner) }
    NessieButton(dashboardsText("openAppsAndConnections"), action: openApps)
  }

  @ViewBuilder private var kinds: some View {
    ForEach(DashboardKind.allCases, id: \.self) { kind in
      let words = Self.words(kind)
      NessieListRow(words.title, subtitle: words.question, accessory: .chevron) { draft.kind = kind }
    }
  }

  static func words(_ kind: DashboardKind) -> (title: String, question: String) {
    switch kind {
    case .stat: return (dashboardsText("numberCard"), dashboardsText("question_number"))
    case .timeseries: return (dashboardsText("trend"), dashboardsText("question_trend"))
    case .bar: return (dashboardsText("breakdown"), dashboardsText("question_breakdown"))
    case .donut: return (dashboardsText("composition"), dashboardsText("question_composition"))
    case .gauge: return (dashboardsText("target"), dashboardsText("question_target"))
    case .scatter: return (dashboardsText("correlation"), dashboardsText("question_correlation"))
    case .table: return (dashboardsText("table"), dashboardsText("question_table"))
    case .status: return (dashboardsText("status"), dashboardsText("question_status"))
    }
  }

  @ViewBuilder private var fields: some View {
    if draft.widget == nil {
      NessieLink(dashboardsText("chooseKind")) { draft.kind = nil }
    }
    NessieFormField(dashboardsText("title"), isRequired: true) {
      NessieTextField(dashboardsText("requestsPerDay"), text: $draft.title)
    }
    NessieFormField(dashboardsText("dataSource"), isRequired: true) {
      NessieSelect(
        dashboardsText("chooseSource"), selection: $draft.sourceID,
        options: (draft.sources ?? []).map { NessieOption($0.id, $0.name) })
    }
    if draft.sourceID != nil, let slot = draft.primarySlot {
      column(slot, $draft.primary)
    }
    if draft.sourceID != nil, let slot = draft.secondarySlot {
      column(slot, $draft.secondary)
    }
    if draft.kind == .stat {
      NessieFormField(dashboardsText("cardIcon")) {
        NessieSelect(
          dashboardsText("noIcon"), selection: $draft.icon,
          options: [NessieOption("", dashboardsText("noIcon"))]
            + DashboardWidgetDraft.icons.map { NessieOption($0, dashboardsText("icon_" + $0)) })
      }
    }
    NessieFormField(dashboardsText("tone")) {
      NessieSelect(
        dashboardsText("tone"), selection: $draft.tone,
        options: DashboardWidgetDraft.tones.map { NessieOption($0, dashboardsText("tone_" + $0)) })
    }
  }

  private func column(_ slot: (label: String, types: Set<String>), _ selection: Binding<String?>) -> some View {
    NessieFormField(slot.label, isRequired: true) {
      NessieSelect(
        dashboardsText("chooseColumn"), selection: selection,
        options: draft.columns.filter { slot.types.contains($0.type) }.map { NessieOption($0.key, $0.label) })
    }
  }
}
