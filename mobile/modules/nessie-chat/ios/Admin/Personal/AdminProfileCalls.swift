import NessieUI
import SwiftUI

private let adminCallsPath = "/api/v1/comms/voice/telephone/calls"
private let adminKnownCallStatuses = [
  "queued", "initiated", "ringing", "in-progress", "completed", "failed", "busy", "no-answer", "canceled",
]

/// The person's recent telephone calls, with the assistant's words for those that have them.
struct AdminProfileCalls: View {
  let session: AdminSession
  @State var history: String?
  @State var page = 1

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieSectionHeader(adminText("sms.myCalls"))
      AdminPersonalLoad(
        key: "calls", failure: adminText("sms.callsLoadFailed"),
        load: { try await session.page(adminCallsPath) }
      ) { data in
        list(data["calls"].items)
      }
    }
    .nessieSheet(
      adminText("sms.callHistory"),
      isPresented: Binding(get: { history != nil }, set: { if !$0 { history = nil } }), size: .large
    ) {
      if let history { transcript(history) }
    }
  }

  @ViewBuilder private func list(_ calls: [ChatValue]) -> some View {
    if calls.isEmpty {
      AdminPersonalHint(text: adminText("sms.noCalls"))
    } else {
      NessieSection {
        ForEach(adminPersonalSlice(calls, page, 10), id: \.id) { call in
          NessieListRow(
            call["direction"].text == "inbound" ? call["fromNumber"].text : call["toNumber"].text,
            subtitle: statusLabel(call), meta: adminPersonalWhen(call["createdAt"].text),
            accessory: call["historyAvailable"].yes ? .chevron : .none,
            action: call["historyAvailable"].yes ? { history = call.id } : nil)
        }
      }
      AdminPager(page: page, pageCount: adminPersonalPages(calls.count, 10), onPage: { page = $0 })
    }
  }

  private func statusLabel(_ call: ChatValue) -> String {
    let ended = call["endedFor"].text
    if !ended.isEmpty { return adminText("sms.callEndedFor." + ended) }
    let status = call["status"].text
    return adminKnownCallStatuses.contains(status) ? adminText("sms.callStatus." + status) : status
  }

  private func transcript(_ callID: String) -> some View {
    AdminPersonalLoad(
      key: "call-" + callID, failure: adminText("sms.callHistoryFailed"),
      load: { try await session.page(adminCallsPath + "/" + adminSegment(callID) + "/history") }
    ) { data in
      let entries = data["entries"].items
      AdminPersonalHint(text: adminText("sms.callHistoryScope"))
      if entries.isEmpty { AdminPersonalHint(text: adminText("sms.callHistoryEmpty")) }
      NessieSection {
        ForEach(entries, id: \.id) { entry in
          NessieListRow(
            entry["text"].text, meta: adminPersonalWhen(entry["receivedAt"].text), titleLines: 20)
        }
      }
      if data["truncated"].yes { AdminPersonalHint(text: adminText("sms.callHistoryTruncated")) }
    }
  }
}
