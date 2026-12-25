import NessieUI
import SwiftUI

/// What a mail list shows: every conversation, the unread, the flagged or those with files, and the
/// fields that narrow a search.
struct MailFilterBar: View {
  @ObservedObject var store: MailInboxStore
  @State private var refining = false

  private var narrowed: Bool { store.typed.hasRefinements }

  var body: some View {
    VStack(spacing: NessieSpace.s8) {
      HStack(spacing: NessieSpace.s8) {
        NessieChipStrip {
          ForEach(MailFilterTab.allCases) { tab in
            NessieChip(tab.title, isSelected: store.filter == tab, action: {
              UISelectionFeedbackGenerator().selectionChanged()
              store.filter = tab
            })
          }
        }
        NessieIconButton(
          .filter, label: L("Search filters"), variant: refining || narrowed ? .tinted : .plain, size: .compact
        ) { withAnimation(.easeInOut(duration: 0.18)) { refining.toggle() } }
        .padding(.trailing, NessieSpace.s8)
      }
      if refining || narrowed { fields.nessiePageMargin() }
    }
    .padding(.vertical, NessieSpace.s8)
  }

  private var fields: some View {
    VStack(spacing: NessieSpace.s8) {
      HStack(spacing: NessieSpace.s8) {
        field(L("From"), $store.typed.from)
        field(L("To"), $store.typed.to)
      }
      HStack(spacing: NessieSpace.s8) {
        field(L("Subject"), $store.typed.subject)
        field(L("Since (YYYY-MM-DD)"), $store.typed.since)
      }
      HStack {
        if !store.typed.isEmpty || !store.search.isEmpty {
          NessieButton(L("Clear"), variant: .plain, size: .compact, destructive: true) {
            store.typed = MailSearchQuery()
            apply()
          }
        }
        Spacer()
        NessieButton(L("Apply filters"), variant: .primary, size: .compact, action: apply)
      }
    }
  }

  private func field(_ title: String, _ text: Binding<String>) -> some View {
    NessieTextField(title, text: text)
      .textInputAutocapitalization(.never)
      .autocorrectionDisabled()
      .onSubmit(apply)
  }

  private func apply() { Task { await store.applySearch() } }
}

/// What can be done with the selected conversations, whichever mailboxes they are in.
struct MailSelectionBar: View {
  @ObservedObject var store: MailInboxStore
  let move: ([MailThreadItem]) -> Void

  var body: some View {
    let targets = store.selectedThreads
    let read = !targets.isEmpty && targets.allSatisfy { !$0.unread }
    let flagged = !targets.isEmpty && targets.allSatisfy(\.flagged)
    VStack(spacing: NessieSpace.s0) {
      NessieDivider()
      HStack {
        Text(String(format: L("%lld selected"), Int64(targets.count))).nessieText(.captionStrong, .inkMuted)
        Spacer()
        NessieLink(L("Select all")) { store.selectAll() }
      }
      .nessiePageMargin()
      HStack(spacing: NessieSpace.s0) {
        button(read ? .markUnread : .markRead, targets)
        button(flagged ? .unflag : .flag, targets)
        action(.move) { move(targets) }
        button(.archive, targets)
        button(.trash, targets)
      }
      .disabled(targets.isEmpty)
      StackBottomClearance()
    }
    .padding(.top, NessieSpace.s8)
  }

  private func button(_ kind: MailOrganiseAction, _ targets: [MailThreadItem]) -> some View {
    action(kind) { Task { await store.organise(targets, kind) } }
  }

  private func action(_ kind: MailOrganiseAction, _ perform: @escaping () -> Void) -> some View {
    MailBarButton(icon: kind.icon, title: kind.title, destructive: kind == .trash, perform: perform)
  }
}

/// One action of the bar under a list or a conversation: its icon over its name.
struct MailBarButton: View {
  let icon: NessieIconName
  let title: String
  var destructive = false
  let perform: () -> Void

  var body: some View {
    Button(role: destructive ? .destructive : nil, action: perform) {
      VStack(spacing: NessieSpace.s2) {
        NessieIcon(icon, size: .lg)
        Text(title).nessieText(.micro).lineLimit(1).minimumScaleFactor(0.8)
      }
      .nessieText(.micro, destructive ? .dangerText : .ink)
      .frame(maxWidth: .infinity, minHeight: NessieSize.touchTarget)
      .contentShape(Rectangle())
    }
    .buttonStyle(.nessieFade)
  }
}
