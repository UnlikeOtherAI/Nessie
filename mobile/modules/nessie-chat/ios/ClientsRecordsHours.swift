import SwiftUI

private let recordsWeek = ["mon","tue","wed","thu","fri","sat","sun"]
private let recordsUnknownDay: ChatValue = .object(["state":.string("unknown"),"intervals":.array([])])
private let recordsWorkday: ChatValue = .object(["start":.number(540),"end":.number(1020),"endDayOffset":.number(0)])

private extension Binding where Value == ChatValue {
  func member(_ key: String) -> Self {
    Binding(get: { wrappedValue[key] }, set: { item in
      var members = wrappedValue.recordsObject
      members[key] = item
      wrappedValue = .object(members)
    })
  }
  func item(_ index: Int) -> Self {
    Binding(get: { wrappedValue.items.indices.contains(index) ? wrappedValue.items[index] : .null }, set: { item in
      var items = wrappedValue.items
      if items.indices.contains(index) { items[index] = item; wrappedValue = .array(items) }
    })
  }
  func append(_ v: Value) { wrappedValue = .array(wrappedValue.items + [v]) }
  func remove(_ i: Int) {
    var items = wrappedValue.items
    if items.indices.contains(i) { items.remove(at: i); wrappedValue = .array(items) }
  }
}

struct RecordsHours: View {
  @Binding var value: ChatValue
  let label: String
  @State private var showing = false
  @State private var draft: ChatValue = .null
  var body: some View {
    Button(label) {
      let week = Dictionary(uniqueKeysWithValues: recordsWeek.map { ($0,recordsUnknownDay) })
      draft = value == .null ? .object(["timeZone":.string(TimeZone.current.identifier),
        "weekly":.object(week),"exceptions":.array([])]) : value
      showing = true
    }
    .sheet(isPresented: $showing) {
      NavigationStack {
        ThemedForm {
          Picker(recordsText("profiles.hours.timeZone"), selection: $draft.member("timeZone")) {
            ForEach(TimeZone.knownTimeZoneIdentifiers,id: \.self) { Text($0).tag(ChatValue.string($0)) }
          }
          ForEach(recordsWeek,id: \.self) { day in
            DisclosureGroup(recordsText("profiles.hours.days." + day)) {
              RecordsHoursDay(value: $draft.member("weekly").member(day))
            }
          }
          ForEach(draft["exceptions"].items.indices,id: \.self) { i in
            let exception = $draft.member("exceptions").item(i)
            RecordsDate(value: exception.member("date"), dateOnly: true, label: recordsText("profiles.hours.exceptionDate"))
            RecordsHoursDay(value: exception.member("hours"))
            Button(recordsText("profiles.hours.removeException")) { $draft.member("exceptions").remove(i) }
          }
          Button(recordsText("profiles.hours.addException")) {
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.dateFormat = "yyyy-MM-dd"
            $draft.member("exceptions").append(.object(["date":.string(formatter.string(from: Date())), "hours":recordsUnknownDay]))
          }.disabled(draft["exceptions"].items.count >= 366)
          Button(recordsText("fields.save")) { value = draft; showing = false }
          if value != .null { Button(recordsText("profiles.clear")) { value = .null; showing = false } }
        }
        .navigationTitle(label)
        .toolbar { Button(recordsText("fields.cancel")) { showing = false } }
      }
    }
  }
}

private struct RecordsHoursDay: View {
  @Binding var value: ChatValue
  var body: some View {
    Picker(recordsText("profiles.hours.intervals"), selection: Binding(get: { value["state"].text }, set: { state in
      value = .object(["state":.string(state),"intervals":.array(state == "intervals" ? [recordsWorkday] : [])])
    })) {
      ForEach(["unknown","closed","all_day","intervals"],id: \.self) {
        Text(recordsText("profiles.hours." + $0)).tag($0)
      }
    }
    if value["state"].text == "intervals" {
      ForEach(value["intervals"].items.indices,id: \.self) { i in
        let interval = $value.member("intervals").item(i)
        ForEach(["start","end"],id: \.self) { member in
          let minutes = interval.member(member)
          DatePicker(recordsText("profiles.hours." + member), selection: Binding(get: {
            let n = minutes.wrappedValue.count % 1440
            return Calendar.current.date(from: DateComponents(hour: n/60, minute: n%60)) ?? Date()
          }, set: { d in
            let parts = Calendar.current.dateComponents([.hour,.minute], from: d)
            minutes.wrappedValue = .number(Double((parts.hour ?? 0)*60 + (parts.minute ?? 0)))
          }), displayedComponents: .hourAndMinute)
        }
        Picker(recordsText("profiles.hours.endDay"), selection: interval.member("endDayOffset")) {
          Text(recordsText("profiles.hours.sameDay")).tag(ChatValue.number(0))
          Text(recordsText("profiles.hours.nextDay")).tag(ChatValue.number(1))
        }
        Button(recordsText("fields.remove")) { $value.member("intervals").remove(i) }
      }
      Button(recordsText("profiles.hours.addInterval")) { $value.member("intervals").append(recordsWorkday) }
        .disabled(value["intervals"].items.count >= 8)
    }
  }
}
