package works.nessie.session

import org.json.JSONObject

// Moving the current account to another team.

/** The server wants the person to sign in again before it opens this team. */
private val endedCodes = setOf("TEAM_SWITCH_REAUTH_REQUIRED", "NO_REFRESH_TOKEN", "INVALID_REFRESH_TOKEN")
private const val BUSY_PAUSE = 1_500L

internal suspend fun SessionCore.switchTeam(choice: TeamChoice): SessionOutcome = enqueue { runSwitch(choice) }.await()

private suspend fun SessionCore.runSwitch(choice: TeamChoice): SessionOutcome {
    val place = place() ?: return SessionOutcome.offline
    if (current == null) reopen(place).let { if (it !is SessionOutcome.SignedIn) return it }
    return when (choice) {
        is TeamChoice.Local -> rotate("/api/auth/switch-context", JSONObject()
            .put("organizationId", choice.organizationId).put("projectId", choice.projectId)
            .put("teamId", choice.teamId), null, place)
        is TeamChoice.Uoa -> {
            val target = choice.target
            current?.takeIf { it.team == target }?.let { return SessionOutcome.SignedIn(it) }
            openWithProvider(target, place) ?: rotate("/api/auth/uoa/team", JSONObject()
                .put("organizationId", target.organizationId).put("teamId", target.teamId), target, place)
        }
    }
}

private suspend fun SessionCore.reopen(place: SessionCore.Place): SessionOutcome {
    val slot = try {
        place.store.lastUsed() ?: AccountSlot.original
    } catch (_: SessionFailure) {
        host.note("The last used account could not be read.")
        return SessionOutcome.offline
    }
    return refresh(slot)
}

// A new proof

/**
 * The browser came back with a code for one exact team. The server checks the bearer before it spends the
 * code and answers an expired one like a stranger's, so the bearer is renewed first.
 */
internal suspend fun SessionCore.prove(target: TeamTarget, fields: JSONObject): SessionOutcome {
    val place = place() ?: return SessionOutcome.offline
    val renewed = current?.let { refresh(it.slot) } ?: reopen(place)
    val session = current
    if (session == null || renewed !is SessionOutcome.SignedIn && renewed !is SessionOutcome.Unavailable) {
        return renewed
    }
    return adopt(ask(target, fields, session, place, 0), target, session, place)
}

private suspend fun SessionCore.ask(
    target: TeamTarget, fields: JSONObject, session: SignedInSession, place: SessionCore.Place, replays: Int,
): SessionAnswer {
    val credential = try {
        credential(session.slot, place)
    } catch (_: SessionFailure) {
        host.note("The credential could not be read.")
        null
    } ?: return SessionAnswer.missing(lost = false)
    fields.put("expectedTeam", JSONObject()
        .put("organizationId", target.organizationId).put("teamId", target.teamId))
    val call = SessionCall("POST", "/api/auth/session", fields, session.token)
    return deliver(call, session.slot, credential, place, replays)
}

/**
 * The answer is a new sign-in that takes this account's slot, so it is checked before it is stored. Until
 * then the old credential, which the server left alone, is the one that counts.
 */
private suspend fun SessionCore.adopt(
    answer: SessionAnswer, target: TeamTarget, session: SignedInSession, place: SessionCore.Place,
): SessionOutcome {
    val payload = answer.payload ?: return outcome(answer, target)
    val change = answer.change as? CredentialChange.Replaced ?: return SessionOutcome.Unavailable(answer.status, null)
    if (payload.team != target || payload.scope.user != session.scope.user) {
        revoke(change.credential, payload.token, session.slot, place)
        return SessionOutcome.Refused("TEAM_TARGET_MISMATCH")
    }
    if (!keep(change, session.slot, place)) return SessionOutcome.Unavailable(answer.status, null)
    return SessionOutcome.SignedIn(admit(payload, session.slot, place))
}

// A switch without the browser

/**
 * The provider opens another of the person's teams from the sign-in they already have. Null when it has
 * nothing to add and the sign-in switches by rotating its own credential: for the provider's own team of
 * that sign-in (`TEAM_SESSION_OWN_TEAM`), or while the provider stays busy.
 */
private suspend fun SessionCore.openWithProvider(target: TeamTarget, place: SessionCore.Place): SessionOutcome? {
    var renewed = false
    var waited = false
    while (true) {
        val session = current ?: return SessionOutcome.SignedOut(null)
        val fields = JSONObject().put("providerId", "uoa").put("teamSession", true)
        val answer = ask(target, fields, session, place, 1)
        val code = answer.code
        if (answer.payload != null || code == null) return adopt(answer, target, session, place)
        if (code == "TEAM_SESSION_OWN_TEAM") return null
        val ended = code in endedCodes
        if (!renewed && (ended || code == "TEAM_IDENTITY_MISMATCH" || code == "TEAM_SWITCH_CONFLICT")) {
            // An expired bearer or a credential that was already rotated reads as any of these.
            renewed = true
            val renewal = refresh(session.slot)
            if (renewal !is SessionOutcome.SignedIn || renewal.session.team == target) return renewal
        } else if (ended) {
            return SessionOutcome.Reauthorise("INTERACTION_REQUIRED", target)
        } else if (code == "TEAM_SWITCH_CONFLICT" || code == "TEAM_SWITCH_UNAVAILABLE") {
            if (waited) return null
            waited = true
            host.pause(BUSY_PAUSE)
        } else {
            return outcome(answer, target)
        }
    }
}

/** [target] is set for a team of the identity provider, whose switch rotates the credential. */
private suspend fun SessionCore.rotate(
    path: String, fields: JSONObject, target: TeamTarget?, place: SessionCore.Place,
): SessionOutcome {
    var renewed = false
    while (true) {
        val session = current ?: return SessionOutcome.SignedOut(null)
        val slot = session.slot
        if (target != null) limitOn(slot)?.let { return SessionOutcome.Unavailable(429, it) }
        val credential = try {
            credential(slot, place)
        } catch (_: SessionFailure) {
            host.note("The credential could not be read.")
            return SessionOutcome.offline
        } ?: return end(slot, null, place)
        val answer = deliver(SessionCall("POST", path, fields, session.token), slot, credential, place, 2)
        val kept = keep(answer.change, slot, place)
        if (answer.change == CredentialChange.Cleared || answer.code in endedCodes) return end(slot, answer.code, place)
        if (target != null && answer.status == 429) limit(slot, answer.retryAfter)
        val payload = answer.payload
        if (payload != null) {
            if (!kept || target != null && answer.change == null) return SessionOutcome.Unavailable(answer.status, null)
            return SessionOutcome.SignedIn(admit(payload, slot, place))
        }
        if (renewed || answer.status != 401 && answer.code != "TEAM_SWITCH_CONFLICT") return outcome(answer, target)
        renewed = true
        val renewal = refresh(slot)
        // A switch whose answer was lost is finished by the next renewal.
        if (renewal !is SessionOutcome.SignedIn || target != null && renewal.session.team == target) return renewal
    }
}
