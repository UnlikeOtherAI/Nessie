import NessieUI
import SwiftUI

/// Confirmation on a post that requires it. Whoever receives it reports that they have seen it once
/// most of the control is on screen, and acknowledges with one press. The author, or an announcement
/// manager, reads who has confirmed and reminds whoever has not. The server decides every press.
struct ChatConfirmationControl: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.chatVisibleRegion) private var region
  let api: ChatAPI
  let message: ChatValue
  let channel: ChatValue

  @State private var receipt: ChatValue = .null
  @State private var receiptAttempt = 0
  @State private var receiptFailed = false
  @State private var sent = false
  @State private var seenFailed = false
  @State private var acknowledging = false
  @State private var acknowledgeFailed = false
  @State private var status: ChatValue?
  @State private var statusFailed = false
  @State private var open = false
  @State private var reminding = false
  @State private var reminderResult: String?
  @State private var reminderFailed = false
  @State private var appeared = false
  @State private var frame = CGRect.null

  private var path: String { "/api/v1/messaging/messages/" + message.id }
  private var author: Bool { message["userId"].text == api.userID }
  private var canViewStatus: Bool { author || channel["viewerCanConfigureAnnouncements"].yes }
  private var eligible: Bool { receipt["eligible"].yes }
  private var seen: Bool { receipt["seen"].yes }
  private var acknowledged: Bool { receipt["acknowledged"].yes }

  /// On screen and readable: at least half of the control lies in the part of the window the
  /// transcript occupies, and the app is in front.
  private var reading: Bool {
    guard appeared, scenePhase == .active else { return false }
    return region.isNull || chatVisibleFraction(frame, in: region) >= 0.5
  }

  private var reportSeen: Bool { eligible && !seen && !sent && !seenFailed && reading }

  private var seenKey: String {
    [reportSeen, eligible, seen, sent, seenFailed].map { $0 ? "1" : "0" }.joined()
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      if receiptFailed, !author {
        NessieErrorState(L("Confirmation status is unavailable."), layout: .inline) { receiptAttempt += 1 }
      }
      if canViewStatus {
        NessieLink(L(open ? "Hide confirmations" : "View confirmations")) {
          open.toggle()
          reminderResult = nil
          reminderFailed = false
        }
      }
      if open, canViewStatus { statusPanel }
      if !author, eligible { acknowledgeRow }
    }
    .onAppear { appeared = true }
    .onDisappear {
      appeared = false
      seenFailed = false
    }
    .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { frame = $0 }
    .task(id: message.id + "/" + String(receiptAttempt)) { await readReceipt() }
    .task(id: seenKey) { await markSeen() }
    .task(id: open) { await watchStatus() }
  }

  // MARK: Reading

  @MainActor private func readReceipt() async {
    guard !author, message.id.isUUID else { return }
    do {
      let next = try await api.get(path + "/confirmation", forceNetwork: true)
      guard api.isActive, !Task.isCancelled else { return }
      if next.isObject {
        receipt = next
        receiptFailed = false
      } else { receiptFailed = true }
    } catch where !Task.isCancelled && api.isActive {
      receiptFailed = true
    } catch {}
  }

  @MainActor private func watchStatus() async {
    while open, !Task.isCancelled {
      await readStatus()
      do { try await Task.sleep(nanoseconds: 10_000_000_000) } catch { return }
    }
  }

  @MainActor private func readStatus() async {
    do {
      let next = try await api.get(path + "/confirmation-status", forceNetwork: true)
      guard api.isActive, !Task.isCancelled else { return }
      if next.isObject {
        status = next
        statusFailed = false
      } else { statusFailed = true }
    } catch where !Task.isCancelled && api.isActive {
      statusFailed = true
    } catch {}
  }

  // MARK: Pressing

  @MainActor private func markSeen() async {
    guard reportSeen else { return }
    sent = true
    do {
      _ = try await api.get(path + "/seen", "POST", [:])
      guard api.isActive, !Task.isCancelled else { return }
      receipt = receipt.updated("seen", true)
    } catch where !Task.isCancelled && api.isActive {
      sent = false
      seenFailed = true
    } catch { sent = false }
  }

  @MainActor private func acknowledge() async {
    guard !acknowledging, !acknowledged else { return }
    acknowledging = true
    acknowledgeFailed = false
    defer { acknowledging = false }
    do {
      _ = try await api.get(path + "/acknowledge", "POST", [:])
      guard api.isActive, !Task.isCancelled else { return }
      receipt = receipt.updated("seen", true).updated("acknowledged", true)
    } catch where !Task.isCancelled && api.isActive {
      acknowledgeFailed = true
    } catch {}
  }

  @MainActor private func remind() async {
    guard !reminding else { return }
    reminding = true
    reminderFailed = false
    reminderResult = nil
    defer { reminding = false }
    do {
      let answer = try await api.get(path + "/remind-unconfirmed", "POST", [:])
      guard api.isActive, !Task.isCancelled else { return }
      reminderResult = answer["queued"].count > 0
        ? L("Reminders queued for eligible people.") : L("No new reminders were needed.")
      await readStatus()
    } catch where !Task.isCancelled && api.isActive {
      reminderFailed = true
    } catch {}
  }

  // MARK: Drawing

  private var acknowledgeRow: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: 10) {
        NessieButton(L(acknowledged ? "Acknowledged" : "Acknowledge"), variant: .primary,
                     isLoading: acknowledging, action: { Task { await acknowledge() } })
          .disabled(acknowledged)
        Text(L("Opening this post reports that you have seen it."))
          .font(.caption).foregroundStyle(palette.textMuted)
          .fixedSize(horizontal: false, vertical: true)
      }
      if seenFailed, !seen {
        Text(L("Could not report this post as seen. Reopen it to retry."))
          .font(.caption).foregroundStyle(palette.danger)
      }
      if acknowledgeFailed {
        Text(L("Could not acknowledge. Try again.")).font(.caption).foregroundStyle(palette.danger)
      }
    }
  }

  private var outstanding: [ChatValue] {
    ["seen", "unseen"].flatMap { confirmationPeople($0, status) }
  }

  private var canRemind: Bool {
    outstanding.contains { !$0["reminderSent"].yes && !$0["reminderPending"].yes }
  }

  private var statusPanel: some View {
    ChatCardShell {
      if let status {
        confirmationSection(L("Acknowledged"), confirmationPeople("acknowledged", status))
        confirmationSection(L("Seen, awaiting confirmation"), confirmationPeople("seen", status))
        confirmationSection(L("Not seen"), confirmationPeople("unseen", status))
        remindersLine
        if status["canRemind"].yes, canRemind {
          NessieButton(L(reminding ? "Queueing reminders…" : "Remind unconfirmed"), variant: .primary,
                       isLoading: reminding) { Task { await remind() } }
        }
        if let reminderResult { Text(reminderResult).font(.caption).foregroundStyle(palette.text) }
        if reminderFailed {
          Text(L("Reminders could not be queued. Try again.")).font(.caption).foregroundStyle(palette.danger)
        }
      } else if statusFailed {
        NessieErrorState(L("Confirmation status is unavailable."), layout: .inline) {
          Task { await readStatus() }
        }
      } else {
        ProgressView().frame(maxWidth: .infinity).accessibilityLabel(L("Loading confirmation status…"))
      }
    }
  }

  private func confirmationPeople(_ group: String, _ status: ChatValue?) -> [ChatValue] {
    status?[group].items ?? []
  }

  private func confirmationSection(_ title: String, _ people: [ChatValue]) -> some View {
    VStack(alignment: .leading, spacing: 3) {
      Text(verbatim: title + " (" + String(people.count) + ")")
        .font(.caption.weight(.semibold)).foregroundStyle(palette.text)
      if people.isEmpty {
        Text(L("Nobody")).font(.subheadline).foregroundStyle(palette.textMuted)
      }
      ForEach(people, id: \.id) { person in
        Text(verbatim: confirmationLine(person)).font(.subheadline).foregroundStyle(palette.text)
      }
    }
  }

  /// A person's name, then what became of their reminder.
  private func confirmationLine(_ person: ChatValue) -> String {
    var line = person["displayName"].text.isEmpty ? L("Unknown user") : person["displayName"].text
    if person["reminderSent"].yes { line += " · " + L("reminded") }
    if person["reminderError"] != .null { line += " · " + L("The reminder could not be sent.") }
    return line
  }

  private var remindersLine: some View {
    let people = outstanding
    let sentCount = people.filter { $0["reminderSent"].yes }.count
    let failedCount = people.filter { $0["reminderError"] != .null && !$0["reminderSent"].yes }.count
    let pending = people.filter { $0["reminderPending"].yes }.count
    let words = [L("Reminders:"), String(sentCount), L("sent"), String(failedCount), L("failed"),
                 String(pending), L("pending")]
    return Text(verbatim: words.joined(separator: " ")).font(.caption).foregroundStyle(palette.textMuted)
  }
}

private extension ChatValue {
  func updated(_ key: String, _ flag: Bool) -> ChatValue {
    guard case .object(var fields) = self else { return self }
    fields[key] = .flag(flag)
    return .object(fields)
  }
}
