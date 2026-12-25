package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private fun PageSession.familySupervisionWord(key: String, vararg values: Pair<String, Any?>) =
    famHome("shell.supervision.$key", *values)

private val familyAlertKinds = listOf("safety", "distress", "guidance", "rule_workaround")

private data class FamilyChildStanding(
    val supervised: Boolean,
    val ageBand: String,
    val refusal: String,
    /** The alert kinds this parent chose; null when the reader is not one of the family's admins. */
    val kinds: Set<String>?,
)

private suspend fun PageSession.familyChildStanding(userId: String): FamilyChildStanding {
    val mark = projObj(familySupervisionPath(userId))
    val user = projObj("/api/auth/me").obj("user")
    val admin = user.strings("roleIds").any { it in familyParentRoles }
    val preferences = user.obj("preferences")
    // The server's own defaults for somebody who never chose; safety is always on.
    val kinds = if (preferences.optJSONArray("supervisorAlertKinds") == null) {
        setOf("safety", "distress", "guidance")
    } else {
        preferences.strings("supervisorAlertKinds").toSet() + "safety"
    }
    return FamilyChildStanding(
        mark.optBoolean("supervised"), mark.text("ageBand"), mark.text("refusal"), kinds.takeIf { admin },
    )
}

/**
 * The child's own settings: whether they are a child and their age, and which alerts the reading
 * parent gets.
 */
@Composable
internal fun FamilyChildSettings(session: PageSession, child: FamilyMember, changed: () -> Unit) {
    val actions = rememberActions()
    val path = familySupervisionPath(child.userId)
    val read = familyUncachedRead("${session.route.owner}:$path:settings", actions.version) {
        session.familyChildStanding(child.userId)
    }
    val value = read.value
    if (value == null) {
        if (read.failed) {
            NessieErrorState(session.familySupervisionWord("loadFailed"), onRetry = { actions.refresh() })
        } else {
            NessieSkeleton(variant = NessieSkeletonVariant.List)
        }
        return
    }
    // What was just pressed, shown until the server's answer replaces it.
    var pressed by remember(value) { mutableStateOf<FamilyChildStanding?>(null) }
    val shown = pressed ?: value
    val failure = session.familySupervisionWord("saveFailed")

    fun write(next: FamilyChildStanding, send: suspend () -> Unit) {
        if (actions.busy != null) return
        pressed = next
        actions.submitRecovering("family-standing", {
            pressed = null
            session.familyRefusalText(it, failure)
        }) {
            send()
            actions.refresh()
        }
    }

    fun mark(supervised: Boolean, ageBand: String) {
        write(shown.copy(supervised = supervised, ageBand = ageBand)) {
            session.exchange(
                path, "PUT",
                JSONObject().put("supervised", supervised).put("ageBand", ageBand.ifEmpty { JSONObject.NULL }),
            )
            changed()
        }
    }

    actions.error?.let { FamilyRefusalLine(it) }
    // The server decides who may be supervised; a refused switch stays, locked, with its reason.
    val about = session.familySupervisionWord("description", "name" to child.name)
    val refused = shown.refusal.takeIf { it.isNotEmpty() }
        ?.let { "$about\n" + session.familySupervisionWord("refusal.$it", "name" to child.name) }
    NessieSection(title = session.familySupervisionWord("title")) {
        NessieSwitchRow(
            session.familySupervisionWord("switch"), shown.supervised,
            { on -> mark(on, if (on) shown.ageBand else "") },
            detail = about,
            isBusy = actions.busy != null, lockedReason = refused,
        )
    }
    if (refused == null && shown.supervised) {
        NessiePageMargin {
            NessieFormField(
                session.familySupervisionWord("ageBand"), help = session.familySupervisionWord("ageBandHint"),
            ) {
                NessieSelect(
                    session.familySupervisionWord("ageBand"), shown.ageBand,
                    { band -> if (band != shown.ageBand) mark(true, band) },
                    listOf(NessieOption("", session.familySupervisionWord("ageBandNone"))) +
                        familyAgeBands.map { NessieOption(it, session.familyAgeBandName(it)) },
                )
            }
        }
    }
    val kinds = shown.kinds ?: return
    NessiePageMargin {
        NessieNotice(
            session.familySupervisionWord("alertKinds.description"),
            title = session.familySupervisionWord("alertKinds.title"),
        )
    }
    NessieSection {
        familyAlertKinds.forEach { kind ->
            key(kind) {
                NessieChoiceRow(
                    session.familySupervisionWord("alertKinds.kinds.$kind.label"), isSelected = kind in kinds,
                    detail = session.familySupervisionWord("alertKinds.kinds.$kind.description"),
                    kind = NessieChoiceKind.Multiple,
                    onClick = {
                        // Safety is always on.
                        if (kind != "safety") {
                            val next = if (kind in kinds) kinds - kind else kinds + kind
                            write(shown.copy(kinds = next)) {
                                session.exchange(
                                    "/api/auth/me/preferences", "PATCH",
                                    JSONObject().put(
                                        "supervisorAlertKinds",
                                        JSONArray(familyAlertKinds.filter(next::contains)),
                                    ),
                                )
                            }
                        }
                    },
                )
            }
        }
    }
}
