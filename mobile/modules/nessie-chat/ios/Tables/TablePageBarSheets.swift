import NessieUI
import SwiftUI

/// The sheets of the bar over a table's rows: Filter, Sort, Columns, Summarise and Save as a view, and Ask,
/// which turns into two of them.
extension TablePage {
  func open(_ wanted: TableSheet) {
    switch wanted {
    case .filter:
      filterDraft.prepare(filter: model.parts.filter, fields: model.fields, pickable: pickable)
    case .sort:
      sortDraft.order = model.parts.order
    case .columns:
      columnsDraft.hidden = model.parts.hidden
    case .summarise:
      summariseDraft.load(model.parts.summary)
    case .saveView:
      saveDraft.prepare(named: model.selectedView?.name)
    case .ask, .fields, .settings:
      break
    }
    sheet = wanted
  }

  /// Whether one sheet is showing; closing it clears the open sheet.
  func presented(_ wanted: TableSheet) -> Binding<Bool> {
    Binding(
      get: { sheet == wanted },
      set: { showing in
        if !showing {
          sheet = nil
          askingFilter = false
          askingExport = false
        }
      })
  }

  /// Apply in the ask sheet's filter: the bar's filter, or the drafted query with its filter changed.
  private func applyAsked() {
    guard let plan = changedPlan else {
      model.parts.filter = filterDraft.predicate
      return
    }
    var parts = tablesAnswersInPanel(plan)
      ? TableQueryParts(filter: nil, order: [], hidden: model.parts.hidden, summary: nil, search: plan.search ?? "")
      : tablePartsFromQuery(plan, hidden: model.parts.hidden)
    parts.filter = filterDraft.undrawable ? plan.filter : filterDraft.predicate
    model.parts = parts
  }

  /// Ask a question. "Build it by hand" turns the same sheet into the Filter sheet: a sheet cannot
  /// open another sheet under itself.
  func askSheet(_ view: some View) -> some View {
    let confirm: NessieSheetAction? = askingExport
      ? exportConfirm
      : askingFilter ? NessieSheetAction(tablesApply) { applyAsked() } : nil
    let title = askingExport
      ? tablesText("transfer.export.title") : askingFilter ? TableSheet.filter.title : TableSheet.ask.title
    return view.nessieSheet(title, isPresented: presented(.ask), size: .large, confirm: confirm) {
      if askingExport {
        exportForm
      } else if askingFilter {
        TableFilterEditor(holder: filterDraft)
      } else {
        TableAskEditor(
          model: model, client: client, tableID: tableID,
          buildByHand: {
            changedPlan = nil
            filterDraft.prepare(filter: model.parts.filter, fields: model.fields, pickable: pickable)
            askingFilter = true
          },
          changeIt: { plan in
            changedPlan = plan
            filterDraft.prepare(filter: plan.filter, fields: model.fields, pickable: pickable)
            askingFilter = true
          },
          exportRows: { target in
            export.prepare(narrowed: model.parts.isNarrowed || model.parts.summary != nil, target: target)
            askingExport = true
          },
          onClose: { sheet = nil })
      }
    }
  }

  func barSheets(_ view: some View) -> some View {
    view
      .nessieSheet(
        TableSheet.filter.title, isPresented: presented(.filter), size: .large,
        confirm: NessieSheetAction(tablesApply) { model.parts.filter = filterDraft.predicate }
      ) {
        TableFilterEditor(holder: filterDraft)
      }
      .nessieSheet(
        TableSheet.sort.title, isPresented: presented(.sort), size: .large,
        confirm: NessieSheetAction(tablesApply) { model.parts.order = sortDraft.order }
      ) {
        TableSortEditor(
          draft: sortDraft,
          options: tablesSortOptions(summary: model.parts.summary, pickable: pickable, fields: model.fields))
      }
      .nessieSheet(
        TableSheet.columns.title, isPresented: presented(.columns), size: .medium,
        confirm: NessieSheetAction(tablesApply) { model.parts.hidden = columnsDraft.hidden }
      ) {
        TableColumnsEditor(draft: columnsDraft, columns: model.detail?.liveColumns ?? [])
      }
      .nessieSheet(
        TableSheet.summarise.title, isPresented: presented(.summarise), size: .large,
        confirm: NessieSheetAction(tablesApply) {
          model.parts = summariseDraft.applied(
            to: model.parts, choices: pickable, fields: model.fields, liveKeys: model.liveKeys)
        }
      ) {
        TableSummariseEditor(
          draft: summariseDraft, choices: pickable,
          showRows: { model.showRows(); summariseDraft.load(nil) })
      }
      .nessieSheet(
        TableSheet.saveView.title, isPresented: presented(.saveView), size: .medium,
        confirm: NessieSheetAction(
          tablesText("query.saveView.save"), disabled: saveDraft.trimmed.isEmpty || saveDraft.saving,
          isLoading: saveDraft.saving
        ) { Task { await saveView() } }
      ) {
        TableSaveViewEditor(draft: saveDraft)
      }
  }

  /// Saves the view, then shows it: the table's views are read again and the new one opened.
  @MainActor private func saveView() async {
    guard let view = await saveDraft.save(model, client: client, tableID: tableID) else { return }
    await model.load(client, tableID: tableID, view: view.id)
    model.select(view: view.id)
    sheet = nil
  }
}
