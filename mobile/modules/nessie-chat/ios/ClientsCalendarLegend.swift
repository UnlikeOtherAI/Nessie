import NessieUI
import SwiftUI

/// What each colour in the day's rows means. The marks are the grid's own tones, so the two cannot differ.
struct ClientsCalendarLegend: View {
  /// The row of time everyone has free is drawn only while no single calendar is open.
  let showsFreeTime: Bool
  /// A month draws how full a day is, not what is on it.
  var isMonth = false

  private struct Mark {
    let tone: NessieTone
    let key: String
  }

  private var marks: [Mark] {
    var marks = isMonth ? [Mark(tone: .accent, key: "legend.taken"), Mark(tone: .warning, key: "away")] : [
      Mark(tone: .accent, key: "legend.titled"), Mark(tone: .info, key: "busy"),
      Mark(tone: .neutral, key: "legend.free"), Mark(tone: .warning, key: "away")
    ]
    if showsFreeTime { marks.append(Mark(tone: .success, key: "freeTime.title")) }
    return marks
  }

  var body: some View {
    NessieSection(calendarText("legend.label")) {
      VStack(alignment: .leading, spacing: NessieSpace.s8) {
        ForEach(marks, id: \.key) { mark in
          HStack(spacing: NessieSpace.s8) {
            NessieDot(mark.tone)
            Text(calendarText(mark.key)).nessieText(.footnote, .ink)
          }.accessibilityElement(children: .combine)
        }
        Text(calendarText("legend.shaded")).nessieText(.footnote, .inkSubtle)
      }
      .padding(.vertical, NessieSpace.s12)
      .nessiePageMargin()
    }
  }

  /// Out of office first, then time its owner marked free, then whether the reader may see what it is.
  static func tone(_ event: ChatValue) -> NessieTone {
    if event["away"].yes { return .warning }
    if event["free"].yes { return .neutral }
    return event["title"].text.isEmpty ? .info : .accent
  }
}
