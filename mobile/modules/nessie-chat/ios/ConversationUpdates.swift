import Foundation

extension ConversationController {
  /// A burst of room events needs one entitled read of the record and one refresh of the open panel.
  func changed(directory: Bool = false) {
    guard !disposed, api.isActive else { return }
    pendingDirectory = pendingDirectory || directory
    guard pendingRefresh == nil else { return }
    pendingRefresh = Task { [weak self] in
      do { try await Task.sleep(for: .milliseconds(220)) } catch { return }
      guard let self else { return }
      pendingRefresh = nil
      if pendingDirectory {
        pendingDirectory = false
        refreshDirectory()
      }
      revision += 1
      await refreshRecord()
    }
  }

  func moveUpdates() {
    guard visible, active, current(api, address), let context = identity().conversationContext,
      var press = ConversationMove.press(move, eligible: context.direct(extras)),
      context.directAgent?.id == press.origin.agent, context.channel.id == press.origin.channel,
      context.thread == press.origin.thread else { return }
    move = press
    let origin = api
    let path = ChatPath.pathname(address)
    moving = Task { [weak self] in
      do {
        let result = try await origin.get(
          "/api/v1/agents/threads/" + press.origin.thread + "/move-updates", "POST",
          ["to": "new", "clientRequestId": press.requestID])
        press.answer(result)
      } catch {
        press.fail(error)
      }
      guard let self, !Task.isCancelled, current(origin, address), ChatPath.pathname(address) == path,
        move?.requestID == press.requestID,
        identity().conversationContext?.directAgent?.id == press.origin.agent else { return }
      move = press
      if case .moved = press.status {
        changed()
        arrive()
      }
    }
  }

  func dismissMove() {
    moving?.cancel()
    move = nil
  }

  private func arrival(_ channel: String, _ thread: String) -> ConversationMove.Arrival {
    .init(user: api.userID, team: api.teamID, generation: api.generation, channel: channel, thread: thread)
  }

  /// Do not navigate from beneath another screen. A covered success belongs to this controller
  /// until it is revealed or removed. Only the actual navigation transfers the one-use notice.
  func arrive() {
    guard visible, active, current(api, address), let context = identity().conversationContext,
      let agent = context.directAgent, !context.thread.isEmpty, identity().parts.count == 4 else { return }
    ChatSeeds.shared.select(context.thread, in: context.channel.id, generation: api.generation)
    if let direct = context.direct(extras), let carry = ChatSeeds.shared.take(arrival(direct.channel, direct.thread)) {
      kept = carry
    }
    guard let press = move, case .moved(let destination) = press.status,
      press.origin.channel == context.channel.id, press.origin.thread == context.thread, press.origin.agent == agent.id
    else { return }
    move = nil
    if let kept = destination.kept {
      ChatSeeds.shared.carry(kept, to: arrival(context.channel.id, destination.thread))
    }
    navigate("/channels/" + context.channel.id + "/threads/" + destination.thread)
  }
}
