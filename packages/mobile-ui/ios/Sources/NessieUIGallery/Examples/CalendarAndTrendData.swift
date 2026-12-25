import NessieUI

let calendarTicks = [
  NessieCalendarTick(0, "08:00"), NessieCalendarTick(0.5, "12:00"), NessieCalendarTick(1, "16:00")
]

func calendarLanes(_ select: @escaping (String) -> Void) -> [NessieCalendarLane] {
  [
    NessieCalendarLane("Ana Novak", detail: "09:00–16:00", working: [NessieCalendarSpan(0.125, 1)], blocks: [
      NessieCalendarBlock(NessieCalendarSpan(0.25, 0.5), label: "Planning · 10:00–12:00") { select("Planning") },
      NessieCalendarBlock(NessieCalendarSpan(0.375, 0.625), label: "Review · 11:00–13:00") { select("Review") }
    ], onLabel: { select("Ana Novak") }),
    NessieCalendarLane("Sam Lee", detail: "08:00–14:00", working: [NessieCalendarSpan(0, 0.75)], blocks: [
      NessieCalendarBlock(NessieCalendarSpan(0.5, 0.75), label: "Available · 12:00–14:00", tone: .success)
    ])
  ]
}

let weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
private let plannedDays: [Int: [NessieDayMark]] = [
  2: [NessieDayMark("Kitchen fitting")],
  9: [
    NessieDayMark("Kitchen fitting"), NessieDayMark("Drive to site", tone: .info),
    NessieDayMark("Team meeting", tone: .info), NessieDayMark("Quote", tone: .success)
  ],
  11: [NessieDayMark("Kitchen fitting"), NessieDayMark("Needs one more", tone: .warning)],
  23: [NessieDayMark("Away", tone: .warning)]
]
private let plannedWords = [
  2: "Kitchen fitting", 9: "Kitchen fitting, Drive to site, Team meeting, Quote", 11: "Kitchen fitting, Needs one more",
  23: "Away"
]

/// December 2026 in whole weeks, from Monday 30 November.
let monthDays: [NessieDay] = (0..<35).map { index in
  let number = String(index == 0 ? 30 : index <= 31 ? index : index - 31)
  return NessieDay(
    number, accessibilityLabel: [number, plannedWords[index]].compactMap { $0 }.joined(separator: ", "),
    marks: plannedDays[index] ?? [], isToday: index == 9, isMuted: index == 0 || index > 31)
}

let trendValues = [("Mon", 4), ("Tue", 7), ("Wed", 6)]
let trendCategories = trendValues.map(\.0)
let trendSeries = [
  NessieChartSeries("Closed tickets", tone: .status(.success), values: trendValues.map { Double($0.1) })
]
