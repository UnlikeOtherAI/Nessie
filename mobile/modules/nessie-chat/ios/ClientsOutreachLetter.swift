import NessieUI
import SwiftUI

/// The line of addresses that has the caret.
enum ReachAddress { case recipient, copy }

/// A prepared message as the letter it is: who it goes to and from, the subject, the whole text and the
/// signature it leaves with. It has no box around it and does not scroll inside itself.
struct ReachLetter: View {
  let api: ChatAPI
  let item: ChatValue
  @Binding var draft: [String: ChatValue]
  @Binding var address: ReachAddress?
  let editable: Bool
  let senders: [ChatValue]
  let media: ChatValue
  let editor: NessieRichTextState
  let signature: ReachSignatureState
  let attachments: ReachAttachments
  let reloadSignature: () -> Void
  let navigate: (String) -> Void
  /// To, Cc and From stand together while one of them is edited.
  @State private var addressing = false

  private var email: Bool { item["channel"].text == "email" }
  /// A follow-up answers a conversation that already has its people.
  private var addressable: Bool { editable && email && item["requestId"] != .null }
  private var from: String { draft["senderEndpointId"]?.text ?? item["endpointId"].text }
  private var fromAddress: String { senders.first { $0.id == from }?["address"].text ?? item["from"].text }
  private var showsCopy: Bool { (addressable && addressing) || !(draft["cc"]?.text ?? "").isEmpty }

  private func field(_ key: String, _ fallback: String = "") -> Binding<String> {
    Binding(get: { draft[key]?.text ?? fallback }, set: { draft[key] = .string($0) })
  }
  private func focus(_ line: ReachAddress, _ focused: Bool) {
    if focused { address = line } else if address == line { address = nil }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s0) {
      if item["lifecycleStage"] != .null {
        NessiePill(inboxStageLabel(item["lifecycleStage"]), stage: clientsStage(item["lifecycleStage"])).nessiePageMargin()
      }
      if addressable { addresses } else { facts }
      if !audience.isEmpty { note(audience) }
      if email { subject }
      VStack(alignment: .leading, spacing: NessieSpace.s24) {
        words
        if !email && editable { length }
        ForEach(media["documents"].items, id: \.self) { document in
          NessieAttachmentPill(
            name: document.label, detail: reachText("share." + document["state"].text), icon: .document)
        }
      }
      .padding(.top, NessieSpace.s16)
      .nessiePageMargin()
      if email && ["to_review", "scheduled"].contains(item["status"].text) {
        ReachOutboxSignatureSection(
          api: api, signature: signature, address: fromAddress, editable: editable,
          reload: reloadSignature, navigate: navigate
        )
        .padding(.top, NessieSpace.s16)
      }
    }
    .nessieAnimation(value: showsCopy)
    .task(id: address) {
      // Moving from To to Cc leaves both of them for a moment.
      if address == nil { try? await Task.sleep(for: .milliseconds(200)) }
      if !Task.isCancelled { addressing = address != nil }
    }
  }

  @ViewBuilder private var addresses: some View {
    line("b.brief.to", field("to", item["recipient"]["address"].text), .recipient)
    if showsCopy { line("b.brief.cc", field("cc"), .copy).transition(.opacity) }
    NessieInlineField(reachText("b.brief.from")) {
      NessieMenu(sections: [senderItems(ofPerson: false), senderItems(ofPerson: true)].filter { !$0.isEmpty }) {
        HStack(spacing: NessieSpace.s4) {
          Text(fromAddress).nessieText(.body, .ink).multilineTextAlignment(.leading)
          NessieIcon(.unfold, size: .sm, role: .inkSubtle)
        }
      }
      .disabled(senders.isEmpty)
    }
  }

  private func line(_ key: String, _ text: Binding<String>, _ line: ReachAddress) -> some View {
    NessieInlineField(reachText(key), text: text) { focus(line, $0) }
      .keyboardType(.emailAddress)
      .textInputAutocapitalization(.never)
      .autocorrectionDisabled()
  }

  private func senderItems(ofPerson personal: Bool) -> [NessieMenuItem] {
    senders.filter { $0["privateMailbox"].yes == personal }.map { sender in
      NessieMenuItem(id: sender.id, sender["address"].text, selected: sender.id == from) {
        draft["senderEndpointId"] = .string(sender.id)
      }
    }
  }

  /// Who reads replies to the address it goes from, while that is the item's own channel.
  private var audience: String {
    let kind = item["fromAudience"].text
    guard !kind.isEmpty, from == item["endpointId"].text else { return "" }
    if kind == "personal" { return accountsText("audience.onlyYou") }
    let team = api.teams.first { $0.id == api.teamID }?.label ?? ""
    return accountsText("audience.sharedWithTeam", ["team": team])
  }

  /// The person, role and business behind an address; the name is left out when it only repeats the business.
  private var identity: String {
    let recipient = item["recipient"]
    let name = recipient["name"].text, business = recipient["business"].text
    let person = !business.isEmpty && name.localizedCaseInsensitiveContains(business) ? "" : name
    let who = [person, recipient["role"].text].filter { !$0.isEmpty }.joined(separator: ", ")
    return [who, business].filter { !$0.isEmpty }.joined(separator: " · ")
  }

  private func note(_ words: String) -> some View {
    Text(words).nessieText(.caption, .inkMuted).nessiePageMargin()
  }

  private var length: some View {
    let count = (draft["body"]?.text ?? "").utf16.count
    let parts = max(1, Int((Double(count) / 160).rounded(.up)))
    return Text(item["channel"].text == "sms"
      ? reachCount("b.message.smsLength", count).replacingOccurrences(of: "{{parts}}", with: String(parts))
      : "\(count) / 3000")
      .nessieText(.caption, .inkMuted)
      .frame(maxWidth: .infinity, alignment: .trailing)
  }

  @ViewBuilder private var facts: some View {
    let address = draft["to"]?.text ?? item["recipient"]["address"].text
    let original = address == item["recipient"]["address"].text && !identity.isEmpty
    fact("b.brief.to", original ? identity + "\n" + address : address)
    if showsCopy { fact("b.brief.cc", draft["cc"]?.text ?? "") }
    fact("b.brief.from", fromAddress)
  }

  private func fact(_ key: String, _ value: String) -> some View {
    NessieInlineField(reachText(key)) { Text(value).nessieText(.body, .ink).textSelection(.enabled) }
  }

  @ViewBuilder private var subject: some View {
    if editable {
      NessieInlineField(reachText("b.message.subject"), text: field("subject"))
    } else {
      fact("b.message.subject", draft["subject"]?.text ?? "")
    }
  }

  @ViewBuilder private var words: some View {
    if email && editable {
      NessieRichTextEditor(
        reachText("b.message.body"), text: field("body"), labels: .reach, style: .page, state: editor)
        .reachAttachments(attachments, api: api, words: field("body"))
      ReachPictures(api: api, words: field("body"), editable: true)
      if attachments.busy && !attachments.adding { NessieSpinner() }
    } else if email {
      ReachReadEmail(api: api, words: draft["body"]?.text ?? "")
    } else if editable {
      NessieTextArea(reachText("b.message.body"), text: field("body"), maxLines: 1000)
    } else {
      Text(draft["body"]?.text ?? "").nessieText(.body, .ink).textSelection(.enabled)
    }
  }
}
