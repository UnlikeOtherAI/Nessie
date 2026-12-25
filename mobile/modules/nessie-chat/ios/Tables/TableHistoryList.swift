import NessieUI
import SwiftUI

/// The History sheet's content: each change as a sentence with its time, the row it names, Show
/// these rows for a change to many, and Restore while what it removed can still be put back.
struct TableHistoryList: View {
  @ObservedObject var model: TableHistoryModel
  let client: TablesClient
  let detail: TableDetail
  let openRow: (String) -> Void
  let showRows: (TablePredicate, String) -> Void
  /// A restore changed the table.
  let changed: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      if let note = model.note {
        NessieNotice(note, tone: .info).nessiePageMargin()
      }
      if let problem = model.problem {
        NessieNotice(problem, tone: .danger).nessiePageMargin()
      }
      if model.loading {
        NessieSpinner()
      } else if model.entries.isEmpty && model.problem == nil {
        Text(tablesText("transfer.history.empty")).nessieText(.body, .inkMuted).nessiePageMargin()
      }
      ForEach(model.entries) { entry in row(entry) }
      NessieLoadMore(model.paging) { Task { await model.more(client, detail: detail) } }
    }
    .task { await model.load(client, detail: detail) }
  }

  @ViewBuilder private func row(_ entry: TableHistoryEntry) -> some View {
    let sentence = model.sentence(entry, detail: detail)
    let target = sentence.rowID.flatMap { model.rowExists($0) ? $0 : nil }
    NessieListRow(
      words(sentence), subtitle: when(entry.happenedAt),
      accessory: target == nil ? .none : .chevron, titleLines: 6,
      action: target.map { id in { openRow(id) } })
    if sentence.showRows != nil || (sentence.restore != nil && detail.access.canEdit) {
      HStack(spacing: NessieSpace.s8) {
        if let rows = sentence.showRows {
          NessieButton(tablesText("transfer.history.showRows"), size: .compact) {
            showRows(rows.filter, rows.search)
          }
        }
        if let restore = sentence.restore, detail.access.canEdit {
          NessieButton(
            tablesText("transfer.history.restore"), size: .compact, isLoading: model.restoring == entry.seq
          ) {
            Task {
              if await model.restore(client, detail: detail, seq: entry.seq, what: restore) {
                changed()
                await model.load(client, detail: detail)
              }
            }
          }
        }
      }
      .nessiePageMargin()
    }
  }

  private func words(_ sentence: TableHistorySentence) -> String {
    guard let count = sentence.count else {
      return tablesWord("transfer.history.change.", sentence.key, sentence.values)
    }
    var values = sentence.values
    values["formatted"] = tableCount(count)
    return tablesWordCount("transfer.history.change.", sentence.key, count, values)
  }

  /// "13:40" today, "yesterday", then the date.
  private func when(_ raw: String) -> String {
    guard let date = tableInstant(raw) else { return "" }
    let locale = chatLocale()
    if Calendar.current.isDateInToday(date) {
      let formatter = DateFormatter()
      formatter.locale = locale
      formatter.timeStyle = .short
      formatter.dateStyle = .none
      return formatter.string(from: date)
    }
    if Calendar.current.isDateInYesterday(date) {
      let formatter = RelativeDateTimeFormatter()
      formatter.locale = locale
      formatter.dateTimeStyle = .named
      return formatter.localizedString(from: DateComponents(day: -1))
    }
    let sameYear = Calendar.current.isDate(date, equalTo: Date(), toGranularity: .year)
    return TableFormats.shared.day(date, locale: locale, year: !sameYear)
  }
}
