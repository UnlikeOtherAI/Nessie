package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.NessieFace
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieRowLeading
import works.nessie.ui.NessieStage
import works.nessie.ui.NessieTone

private val knownStageTones = mapOf(
    "lead" to NessieTone.Info, "prospect" to NessieTone.Info, "active" to NessieTone.Warning,
    "customer" to NessieTone.Success, "partner" to NessieTone.Accent, "former" to NessieTone.Neutral,
    "other" to NessieTone.Neutral,
)

/** The tone of a stage whose team chose no colour, decided by its key as the web's `lifecycleStageTone` does. */
internal fun lifecycleStageTone(key: String): NessieTone = knownStageTones[key.lowercase()] ?: run {
    var hash = 0x811c9dc5.toInt()
    for (unit in key) hash = (hash xor unit.code) * 0x01000193
    listOf(NessieTone.Info, NessieTone.Success, NessieTone.Warning, NessieTone.Accent)[(hash.toUInt() % 4u).toInt()]
}

private val stageFaces = mapOf(
    "uncontacted" to NessieFace.Smile, "cold" to NessieFace.Meh, "prospect" to NessieFace.SmilePlus,
    "client" to NessieFace.Laugh, "rejected" to NessieFace.Frown, "cancelled" to NessieFace.Annoyed,
    "other" to NessieFace.Meh,
)
private val stageIcons = mapOf(
    "archive" to NessieIconName.Archive, "bolt" to NessieIconName.Zap, "briefcase" to NessieIconName.Briefcase,
    "check" to NessieIconName.Check, "circle-check" to NessieIconName.CheckCircle, "clock" to NessieIconName.Clock,
    "flag" to NessieIconName.Flag, "handshake" to NessieIconName.Handshake, "heart" to NessieIconName.Heart,
    "seedling" to NessieIconName.Sprout, "star" to NessieIconName.Star, "tag" to NessieIconName.Pricing,
    "trophy" to NessieIconName.Trophy, "user" to NessieIconName.Person, "users" to NessieIconName.Users,
)

/**
 * A lifecycle stage as the web's `LifecycleStageMark` draws it: a shipped sales stage's face, else the icon its
 * team gave it.
 */
internal fun clientsStage(key: String, mark: String = "", icon: String = "", color: String = "") = NessieStage(
    face = stageFaces[mark], icon = stageIcons[icon] ?: NessieIconName.LifecycleStage,
    color = color.ifEmpty { null }, tone = lifecycleStageTone(key),
)

/** A stage as the server sends it: an outbox stage by its `key`, a CRM field option by its `value`. */
internal fun clientsStage(stage: JSONObject) = clientsStage(
    stage.text("key").ifEmpty { stage.text("value") }, stage.text("mark"), stage.text("icon"), stage.text("color"),
)

internal data class ClientsStageOption(val value: String, val name: String, val stage: NessieStage)

/** Picks a stage, or a stage's mark: the row shows the chosen one, the sheet lists each beside its name. */
@Composable
internal fun ClientsStageMarkPicker(
    title: String, value: String, options: List<ClientsStageOption>, onPick: (String) -> Unit,
) {
    LeadingPicker(
        title, value, options.map { LeadingOption(it.value, it.name, NessieRowLeading.Stage(it.stage)) },
        onPick = onPick,
    )
}
