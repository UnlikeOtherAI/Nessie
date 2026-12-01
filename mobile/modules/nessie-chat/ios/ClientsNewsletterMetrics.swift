import Foundation

struct NewsletterMetrics {
  let counts: ChatValue
  var delivered: Int { max(0,counts["sent"].count - counts["bounced"].count) }
  var left: Int { counts["unsubscribedAll"].count + counts["unsubscribedList"].count }
  func rate(_ metric: String) -> Double {
    let base = metric == "bounced" ? counts["sent"].count : delivered
    let number = metric == "unsubscribed" ? left : counts[metric].count
    return base > 0 ? Double(number) / Double(base) : 0
  }
  static func average(_ metric: String, in campaigns: [ChatValue]) -> Double {
    let sent = campaigns.filter { $0["status"].text == "sent" }.map { NewsletterMetrics(counts:$0["counts"]) }
      .filter { $0.delivered > 0 }
    return sent.isEmpty ? 0 : sent.reduce(0) { $0 + $1.rate(metric) } / Double(sent.count)
  }
  func comparison(_ metric: String, with average: Double) -> String {
    guard average > 0 else { return "typical" }
    let ratio = rate(metric) / average
    return ratio >= 1.2 ? "above" : ratio <= 0.8 ? "below" : "typical"
  }
}
