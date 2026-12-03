import Foundation

/// A customer's question put to a colleague (`clientsQuestion`): the card holds the customer's own words and a
/// colleague's answer, and pressing Share authorizes the agent to use that answer. The server owns the wording of
/// the labels as keys only, so they are translated here; the customer's words and the colleague's answer stay exactly
/// theirs. This is the web card's `clientsQuestionCardLabels`, in the same words.
enum NativeCustomerQuestion {
  /// The server's refusals of this card, in the reader's language.
  static func refusal(_ failure: Error) -> String? {
    switch (failure as? ChatFailure)?.code {
    case "CLIENTS_QUESTION_UNAVAILABLE":
      return L("This customer question is no longer available. Review the latest question before sharing an answer.")
    case "AUTHORIZATION_UNAVAILABLE":
      return L("Access is temporarily unavailable. Your answer has not been shared. Try again.")
    default: return nil
    }
  }

  private static func subtitle(status: String, delivery: String) -> String {
    guard status == "resolved" else {
      return L("Sharing authorizes the agent to use your answer in its reply to this customer without another Send.")
    }
    switch delivery {
    case "sent": return L("Reply sent to this customer.")
    case "access_required":
      return L(
        "Reply stopped because access could not be confirmed. Ask an account manager to check access; your shared answer is saved.")
    case "review_required":
      return L("The reply needs review. Ask an account manager to review it in customer activity.")
    case "stopped":
      return L(
        "The reply has not been sent. Ask an account manager to check customer activity; your shared answer is saved.")
    default: return L("Answer shared; the customer’s agent is resuming.")
    }
  }

  private static func block(_ block: ChatValue) -> ChatValue {
    guard case .object(var fields) = block else { return block }
    switch block["type"].text {
    case "input" where block["key"].text == "answer":
      fields["label"] = .string(L("Answer to share with this customer"))
    case "details":
      fields["summary"] = .string(L("Customer’s message"))
    case "fields":
      let labels = [L("Customer"), L("Received by"), L("Subject")]
      fields["items"] = .array(block["items"].items.enumerated().map { index, item -> ChatValue in
        guard index < labels.count, case .object(var entry) = item else { return item }
        entry["label"] = .string(labels[index])
        return .object(entry)
      })
    default: return block
    }
    return .object(fields)
  }

  /// The card as the person reads it: the server's structure with its labels in their language.
  static func relabelled(_ card: ChatValue) -> ChatValue {
    guard card["clientsQuestion"].yes, case .object(var fields) = card else { return card }
    fields["title"] = .string(L("Answer for a customer"))
    fields["subtitle"] = .string(
      subtitle(status: card["status"].text, delivery: card["clientsQuestionDelivery"].text))
    fields["blocks"] = .array(card["blocks"].items.map(block))
    fields["actions"] = .array(card["actions"].items.map { action -> ChatValue in
      guard action["key"].text == "share_answer", case .object(var entry) = action else { return action }
      entry["label"] = .string(L("Share answer"))
      return .object(entry)
    })
    if case .object(var resolution) = card["resolution"] {
      resolution["actionLabel"] = .string(L("Answer shared"))
      fields["resolution"] = .object(resolution)
    }
    return .object(fields)
  }
}
