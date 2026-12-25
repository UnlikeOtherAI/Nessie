import NessieUI
import SwiftUI

// The widgets on the web's grid: one column on a phone, the eight and twelve column arrangements wider.

private struct DashboardBreakpoint {
  let name: String
  let minWidth: CGFloat
  let columns: Int
}

/// The breakpoints of the web's grid, narrowest first; the order `onChange` answers by.
private let dashboardGrids = [
  DashboardBreakpoint(name: "sm", minWidth: 0, columns: 4), DashboardBreakpoint(name: "md", minWidth: 600, columns: 8),
  DashboardBreakpoint(name: "lg", minWidth: 900, columns: 12)
]

extension DashboardPage {
  @ViewBuilder func grid(_ detail: DashboardDetail) -> some View {
    let layout = arrangement.edited ?? detail.completeLayout
    if arrangement.editing {
      HStack {
        if arrangement.conflict {
          Text(dashboardsText("common.autosave.conflict")).nessieText(.caption, .inkMuted)
        } else {
          NessieSaveStatus(arrangement.state) { arrangement.retry(model) }
        }
      }
      .nessiePageMargin()
    }
    NessieArrangeGrid(
      layouts: dashboardGrids.map { grid in
        NessieArrangeLayout(
          minWidth: grid.minWidth, columns: grid.columns, oneColumn: grid.name == "sm",
          items: items(detail, layout[grid.name] ?? [], columns: grid.columns))
      },
      isEditing: arrangement.editing, labels: arrangeLabels, actions: widgetActions,
      onChange: { index, items in
        let name = dashboardGrids[index].name
        var next = layout
        next[name] = items.map { item in
          DashboardRect(
            widgetID: item.id,
            cells: DashboardCells(column: item.column, row: item.row, width: item.width, height: item.height))
        }
        arrangement.commit(next, model: model)
      },
      content: { id in
        if let widget = detail.widgets.first(where: { $0.id == id }) { card(widget) }
      })
      .nessiePageMargin()
  }

  private func items(_ detail: DashboardDetail, _ rects: [DashboardRect], columns: Int) -> [NessieArrangeItem] {
    rects.compactMap { rect in
      guard let widget = detail.widgets.first(where: { $0.id == rect.widgetID }) else { return nil }
      let limit = dashboardSizeLimit(widget.kind)
      return NessieArrangeItem(
        id: widget.id, title: widget.title.isEmpty ? dashboardsText("widget") : widget.title,
        column: rect.column, row: rect.row, width: rect.width, height: rect.height,
        minWidth: min(limit.minWidth, columns), maxWidth: min(limit.maxWidth, columns),
        minHeight: limit.minHeight, maxHeight: limit.maxHeight)
    }
  }

  private func card(_ widget: DashboardWidget) -> some View {
    DashboardWidgetCard(
      widget: widget, projection: model.projections[widget.id],
      failed: model.failedWidgets.contains(widget.id),
      onRetry: model.archived ? nil : { Task { await model.refresh(widget.id) } },
      lit: follow && !arrangement.editing && model.changed.contains(widget.id),
      inGrid: true, actions: { EmptyView() })
      .id(widget.id)
  }

  private func widgetActions(_ widgetID: String) -> [NessieMenuItem] {
    guard let widget = model.detail?.widgets.first(where: { $0.id == widgetID }) else { return [] }
    return [
      NessieMenuItem(dashboardsText("projects.dashboardDetail.edit"), icon: .pencil) { present(widget) },
      NessieMenuItem(dashboardsText("projects.checklist.remove"), icon: .trash, destructive: true) {
        removing = widget
      }
    ]
  }

  private var arrangeLabels: NessieArrangeLabels {
    NessieArrangeLabels(
      move: dashboardsText("arrange.move"), resize: dashboardsText("arrange.resize"),
      moveUp: dashboardsText("projects.ticketGrouping.moveUp"),
      moveDown: dashboardsText("projects.ticketGrouping.moveDown"),
      moveLeft: dashboardsText("arrange.moveLeft"), moveRight: dashboardsText("arrange.moveRight"),
      wider: dashboardsText("arrange.wider"), narrower: dashboardsText("arrange.narrower"),
      taller: dashboardsText("arrange.taller"), shorter: dashboardsText("arrange.shorter"))
  }
}
