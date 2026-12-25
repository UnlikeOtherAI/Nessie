package works.nessie.chat

import org.json.JSONObject
import works.nessie.ui.NessieFace
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieMarkName
import works.nessie.ui.NessieStage
import works.nessie.ui.NessieTone

/**
 * The web's registry and the design system name some icons differently. These are the registry's names for icons
 * the design system has. `menu-column-icons.test.ts` reads this list, and fails for a name that no icon answers.
 */
private val webNames = mapOf(
    "ban" to NessieIconName.CloseCircle,
    "bellOff" to NessieIconName.Mute,
    "box" to NessieIconName.PackageCheck,
    "circleCheck" to NessieIconName.CheckCircle,
    "circleStop" to NessieIconName.Stop,
    "circleX" to NessieIconName.CloseCircle,
    "hash" to NessieIconName.Channel,
    "laugh" to NessieIconName.Smile,
    "listOrdered" to NessieIconName.NumberedList,
    "mic" to NessieIconName.Microphone,
    "pinOff" to NessieIconName.Pin,
    "reorder" to NessieIconName.Grip,
    "server" to NessieIconName.Database,
    "shoppingBasket" to NessieIconName.AgentStore,
    "smilePlus" to NessieIconName.Smile,
    "squarePen" to NessieIconName.PencilLine,
    "triangleAlert" to NessieIconName.Warning,
)

private fun plain(name: String) = name.replace("-", "").replace("_", "").lowercase()

private val menuIcons = NessieIconName.entries.associateBy { plain(it.name) } + webNames.mapKeys { plain(it.key) }

internal fun menuIcon(raw: String) = menuIcons[plain(raw)]

/** A service's own mark, by the name the list sends. */
internal fun menuMark(raw: String) = NessieMarkName.entries.firstOrNull { it.name.equals(raw, ignoreCase = true) }

/** The stage a row stands for, when the list sent one: its face, or its icon. */
internal fun menuStage(entry: JSONObject, icon: NessieIconName?): NessieStage? {
    val tone = entry.text("tone").ifEmpty { return null }
    val face = entry.text("face")
    return NessieStage(
        face = NessieFace.entries.firstOrNull { it.name.equals(face, ignoreCase = true) },
        icon = icon ?: NessieIconName.LifecycleStage,
        color = entry.text("color").ifEmpty { null },
        tone = NessieTone.entries.firstOrNull { it.name.equals(tone, ignoreCase = true) } ?: NessieTone.Accent,
    )
}
