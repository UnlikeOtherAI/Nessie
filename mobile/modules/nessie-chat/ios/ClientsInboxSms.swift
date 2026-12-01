import Foundation

/// SMS is billed in GSM septets or UTF-16 units. Concatenated messages have smaller segment budgets.
func inboxSmsEstimate(_ text: String) -> String {
  let basic = Set("@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà".unicodeScalars)
  let extended = Set("\u{000C}^{}\\[~]|€".unicodeScalars)
  let gsm = text.unicodeScalars.allSatisfy { basic.contains($0) || extended.contains($0) }
  let units = gsm ? text.unicodeScalars.reduce(0) { $0 + (extended.contains($1) ? 2 : 1) } : text.utf16.count
  let single = gsm ? 160 : 70
  let multiple = gsm ? 153 : 67
  let segments = units == 0 ? 0 : units <= single ? 1 : (units + multiple - 1) / multiple
  return inboxFormat("sms.segmentEstimate", ["segments": String(segments), "encoding": gsm ? "GSM-7" : "UCS-2"])
}
