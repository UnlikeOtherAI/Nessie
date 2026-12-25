package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** The software signals a project is missing. Each says where to fix it, or can be marked "Not needed". */
@Composable
internal fun ProjectQualitySection(writer: ProjectWriter, readiness: JSONObject) {
    if (!readiness.optBoolean("isSoftwareProject")) return
    val missing = readiness.rows("checks")
        .filter { it.text("status") == "missing" && it.text("id") != "project_brief" }
    if (missing.isEmpty()) return
    val session = writer.session
    val canManage = readiness.optBoolean("canManage")
    val update: (JSONObject) -> Unit = { body ->
        writer.change("quality", session.proj("qualityReadiness.updateFailed")) {
            session.exchange("${writer.path}/quality-readiness", "PUT", body)
        }
    }
    NessieSection(
        title = session.proj("qualityReadiness.title"), footer = session.proj("qualityReadiness.subtitle"),
    ) {
        if (canManage) {
            NessieListRow(
                session.proj("qualityReadiness.manage"),
                accessory = NessieRowAccessory.Chevron,
                onClick = { session.open(projPath(writer.projectId, "settings")) },
            )
            NessieListRow(
                session.proj("qualityReadiness.notSoftwareProject"),
                onClick = { update(JSONObject().put("hidden", true)) },
            )
        }
    }
    missing.forEach { check ->
        val id = check.text("id")
        val words = "qualityReadiness.items.$id"
        NessiePageMargin {
            NessieCard {
                NessieCardHeader(session.proj("$words.title"))
                NessieText(session.proj("$words.description"), color = NessieColorRole.InkMuted)
                NessieButtonRow {
                    NessieButton(
                        session.proj("$words.action"),
                        onClick = { session.open(check.text("actionHref")) },
                        size = NessieButtonSize.Compact,
                    )
                    if (canManage) {
                        NessieButton(
                            session.proj("qualityReadiness.notNeeded"),
                            onClick = { update(JSONObject().put("dismissCheckId", id)) },
                            variant = NessieButtonVariant.Plain,
                            size = NessieButtonSize.Compact,
                            enabled = !writer.busy,
                        )
                    }
                }
            }
        }
    }
}

private fun sessionIsWaiting(item: JSONObject): Boolean =
    item.text("state") in listOf("waiting", "approval", "input", "question", "secret", "paused")

private fun PageSession.pulseLabel(item: JSONObject): String {
    val kind = item.text("kind")
    if (kind != "coding_session") return proj("operationalSignals.pulse.kinds.$kind")
    if (sessionIsWaiting(item)) return proj("operationalSignals.pulse.sessionStates.waiting")
    return when (item.text("state")) {
        "starting" -> proj("operationalSignals.pulse.sessionStates.starting")
        "unknown" -> proj("operationalSignals.pulse.sessionStates.active")
        else -> proj("operationalSignals.pulse.kinds.coding_session")
    }
}

private fun pulseTone(item: JSONObject): NessieTone = when {
    item.text("kind") == "failed_verification" -> NessieTone.Danger
    item.text("kind") == "coding_session" && !sessionIsWaiting(item) -> NessieTone.Accent
    else -> NessieTone.Warning
}

/** What is running or waiting, what customers and production are pressing on, and mistakes that came back. */
@Composable
internal fun ProjectSignalsSections(writer: ProjectWriter, readiness: JSONObject) {
    val session = writer.session
    val pulse = readiness.rows("engineeringPulse")
    if (pulse.isNotEmpty()) {
        NessieSection(title = session.proj("operationalSignals.pulse.title")) {
            pulse.forEach { item ->
                NessieListRow(
                    item.text("title"),
                    subtitle = projDetails(session.pulseLabel(item), item.text("model")),
                    leading = NessieRowLeading.Dot(pulseTone(item)),
                    accessory = NessieRowAccessory.Chevron,
                    onClick = { session.open(item.text("href")) },
                )
            }
        }
    }
    val pressure = readiness.rows("pressure")
    if (pressure.isNotEmpty()) {
        NessieSection(title = session.proj("operationalSignals.pressure.title")) {
            pressure.forEach { item ->
                NessieListRow(
                    item.text("title"),
                    subtitle = session.proj("operationalSignals.pressure.kinds.${item.text("kind")}"),
                    leading = NessieRowLeading.Dot(
                        if (item.text("kind") == "sentry_crash") NessieTone.Danger else NessieTone.Warning,
                    ),
                    accessory = NessieRowAccessory.Chevron,
                    onClick = { session.open(item.text("href")) },
                )
            }
        }
    }
    val corrections = readiness.rows("regressedCorrections")
    if (corrections.isEmpty()) return
    val resolve: (String, String) -> Unit = { id, action ->
        writer.change("correction", session.proj("operationalSignals.corrections.actionError")) {
            session.exchange("${writer.path}/corrections/${segment(id)}", "POST", JSONObject().put("action", action))
        }
    }
    NessieSectionHeader(session.proj("operationalSignals.corrections.title"), count = corrections.size)
    corrections.forEach { item ->
        NessiePageMargin {
            NessieCard {
                NessieCardHeader(item.text("rule"))
                NessieText(
                    projDetails(
                        session.projCount(
                            "operationalSignals.corrections.recurred", item.optInt("recurrenceCount"),
                        ),
                        if (item.isNull("lastNotes")) "" else item.text("lastNotes"),
                    ),
                    role = NessieTextRole.Footnote,
                    color = NessieColorRole.InkMuted,
                )
                NessieButtonRow {
                    if (readiness.optBoolean("canManage")) {
                        NessieButton(
                            session.proj("operationalSignals.corrections.markKept"),
                            onClick = { resolve(item.id, "kept") },
                            size = NessieButtonSize.Compact,
                            enabled = !writer.busy,
                        )
                        NessieButton(
                            session.proj("operationalSignals.corrections.retire"),
                            onClick = { resolve(item.id, "retire") },
                            variant = NessieButtonVariant.Plain,
                            size = NessieButtonSize.Compact,
                            enabled = !writer.busy,
                        )
                    } else {
                        NessieButton(
                            session.proj("operationalSignals.corrections.review"),
                            onClick = { session.open(item.text("href")) },
                            variant = NessieButtonVariant.Plain,
                            size = NessieButtonSize.Compact,
                        )
                    }
                }
            }
        }
    }
}
