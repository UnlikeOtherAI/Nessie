import Foundation

// The closed `NumberFormat` shapes and the freshness mark's own words, in the reader's language.

func dashboardNumberText(_ value: Double, _ format: DashboardNumberFormat? = nil) -> String {
  let locale = chatLocale()
  guard let format else { return value.formatted(.number.precision(.fractionLength(0...2)).locale(locale)) }
  switch format.kind {
  case "currency":
    return value.formatted(
      .currency(code: format.currency ?? "USD").precision(.fractionLength(0...(format.precision ?? 0)))
        .locale(locale))
  case "percent":
    return value.formatted(.percent.precision(.fractionLength(0...(format.precision ?? 1))).locale(locale))
  case "compact_number":
    let style = FloatingPointFormatStyle<Double>.number
      .precision(.fractionLength(0...(format.precision ?? 1))).locale(locale)
    if #available(iOS 18.0, *) { return value.formatted(style.notation(.compactName)) }
    return value.formatted(style)
  case "duration": return dashboardDuration(value, unit: format.unit)
  case "bytes": return dashboardBytes(value)
  default:
    let number = value.formatted(.number.precision(.fractionLength(0...(format.precision ?? 2))).locale(locale))
    guard let unit = format.unit, !unit.isEmpty else { return number }
    return number + " " + unit
  }
}

/** A number where space is short: the widget's own format, shortened once the axis reaches ten thousand. */
func dashboardAxisNumber(_ value: Double, _ format: DashboardNumberFormat?, scale: Double) -> String {
  let plain = format.map { ["number", "compact_number"].contains($0.kind) && ($0.unit ?? "").isEmpty } ?? true
  if scale >= 10_000, plain, #available(iOS 18.0, *) {
    return value.formatted(
      FloatingPointFormatStyle<Double>.number.precision(.fractionLength(0...1)).locale(chatLocale())
        .notation(.compactName))
  }
  return dashboardNumberText(value, format)
}

private func dashboardDuration(_ value: Double, unit: String?) -> String {
  let seconds = unit == "h" ? value * 3600 : unit == "m" ? value * 60 : value
  let allowed: Set<Duration.UnitsFormatStyle.Unit>
  if seconds < 1 {
    allowed = [.milliseconds]
  } else if seconds < 60 {
    allowed = [.seconds]
  } else if seconds < 3600 {
    allowed = [.minutes]
  } else {
    allowed = seconds < 86400 ? [.hours] : [.days]
  }
  let whole = seconds < 1 || (seconds >= 60 && seconds < 3600)
  return Duration.seconds(seconds).formatted(
    .units(allowed: allowed, width: .abbreviated, fractionalPart: .show(length: whole ? 0 : 1))
      .locale(chatLocale()))
}

private func dashboardBytes(_ value: Double) -> String {
  let units = ["B", "KB", "MB", "GB", "TB"]
  var size = value
  var unit = 0
  while size >= 1024 && unit < units.count - 1 {
    size /= 1024
    unit += 1
  }
  let digits = size < 10 && unit > 0 ? 1 : 0
  return size.formatted(.number.precision(.fractionLength(0...digits)).locale(chatLocale())) + " " + units[unit]
}

/** An empty cell is a dash and is never read as zero. A date column reads as a date. */
func dashboardCellText(_ value: ChatValue?, _ format: DashboardNumberFormat? = nil, type: String = "") -> String {
  switch value ?? .null {
  case .number(let number): return dashboardNumberText(number, format)
  case .flag(let flag): return flag ? dashboardsText("yes") : dashboardsText("no")
  case .string(let string): return type == "datetime" ? dashboardMoment(string) : string
  default: return "—"
  }
}

func dashboardDate(_ iso: String) -> Date? {
  if let date = try? Date(iso, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) { return date }
  if let date = try? Date(iso, strategy: Date.ISO8601FormatStyle()) { return date }
  return try? Date(iso, strategy: Date.ISO8601FormatStyle().year().month().day())
}

func dashboardMoment(_ iso: String) -> String {
  guard let date = dashboardDate(iso) else { return iso }
  let thisYear = Calendar.current.isDate(date, equalTo: Date(), toGranularity: .year)
  let style = Date.FormatStyle(locale: chatLocale()).day().month(.abbreviated).hour().minute()
  return date.formatted(thisYear ? style : style.year())
}

/** A time axis label: the day, or the text itself where it is no date. */
func dashboardAxisText(_ value: ChatValue?) -> String {
  guard let string = value?.dashboardString else { return value.flatMap(dashboardPlain) ?? "—" }
  guard let date = dashboardDate(string) else { return string }
  return date.formatted(Date.FormatStyle(locale: chatLocale()).month(.abbreviated).day())
}

func dashboardAgo(_ iso: String?) -> String {
  guard let iso else { return dashboardsText("relative_never") }
  guard let date = dashboardDate(iso) else { return dashboardsText("relative_unknown") }
  let seconds = Date().timeIntervalSince(date)
  if seconds < 30 { return dashboardsText("relative_justNow") }
  let locale = chatLocale()
  if seconds < 86400 {
    return date.formatted(.relative(presentation: .numeric, unitsStyle: .abbreviated).locale(locale))
  }
  if seconds < 172800 {
    let time = date.formatted(Date.FormatStyle(locale: locale).hour().minute())
    return dashboardsText("relative_yesterday", ["time": time])
  }
  return date.formatted(Date.FormatStyle(locale: locale).month(.abbreviated).day())
}
