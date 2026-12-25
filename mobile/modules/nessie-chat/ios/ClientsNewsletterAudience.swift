import SwiftUI

/// Who gets a campaign, as far as it is known: the reading, then the count and everyone left out.
struct NewsletterAudienceLines: View {
  let audience: ChatValue
  let resend: Bool
  private var skipped: [(reason: String, count: Int)] {
    guard case .object(let skips) = audience["skipped"] else { return [] }
    return skips.keys.sorted().compactMap { key in
      let count = skips[key]?.count ?? 0
      return count > 0 ? (key, count) : nil
    }
  }
  var body: some View {
    if audience["state"].text != "ready" {
      let looked = audience["looked"].count
      let total = audience["total"].count
      let reading = newsletterText(audience == .null ? "audience.starting" : "audience.reading",
        ["looked": looked.formatted(), "total": total.formatted()])
      Text(reading)
      if total > 0 {
        ProgressView(value: Double(min(looked, total)), total: Double(total))
      } else {
        ProgressView()
      }
    } else {
      let left = skipped.reduce(0) { $0 + $1.count }
      if audience["recipients"].count < 1 {
        Text(newsletterText(left > 0 ? "audience.nobodyLeft" : "audience.nobodyOnList"))
      }
      if left > 0 {
        Text(newsletterText(resend ? "skipped.leadResend" : "skipped.lead", ["count": left.formatted()]))
        ForEach(skipped, id: \.reason) { row in
          Text("• " + newsletterText("skipped." + row.reason, ["count": row.count.formatted()]))
        }
      }
    }
  }
}
