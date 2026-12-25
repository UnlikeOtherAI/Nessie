package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import org.json.JSONObject
import works.nessie.ui.*

private const val basicCatalogue = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"
private val basicIdentifier = Regex("[A-Za-z_][A-Za-z_0-9]{0,63}")
private val reservedBindings = setOf("__proto__", "constructor", "prototype")

internal data class CardBasicNode(
    val type: String, val children: List<String> = emptyList(), val text: String = "", val variant: String = "",
)

internal data class CardBasicSurface(val id: String, val nodes: Map<String, CardBasicNode>)

internal fun readBasicCard(wire: JSONObject): CardBasicSurface? {
    if (wire.keys().asSequence().toSet() != setOf("version", "createSurface") ||
        wire.text("version") != "1.0") return null
    val surface = wire.obj("createSurface")
    val id = surface.text("surfaceId")
    if (id.length !in 1..160 || surface.text("catalogId") != basicCatalogue ||
        surface.has("sendDataModel") && surface.opt("sendDataModel") != false ||
        surface.keys().asSequence().any { it !in setOf(
            "catalogId", "surfaceId", "components", "dataModel", "sendDataModel",
        ) }) return null
    val bindings = surface.optJSONObject("dataModel")
    if (surface.has("dataModel") && bindings == null || (bindings?.length() ?: 0) > 64) return null
    var budget = 0
    bindings?.keys()?.forEach { name ->
        val value = bindings.opt(name) as? String ?: return null
        if (!basicIdentifier.matches(name) || name in reservedBindings || value.length > 4000) return null
        budget += value.length
    }
    val rows = surface.rows("components")
    if (rows.size !in 1..64 || rows.size != surface.optJSONArray("components")?.length()) return null
    val nodes = mutableMapOf<String, CardBasicNode>()
    for (row in rows) {
        val name = row.id
        if (!basicIdentifier.matches(name) || name in nodes) return null
        val type = row.text("component")
        val properties = row.keys().asSequence().toSet() - setOf("id", "component")
        val node = when (type) {
            "Row", "Column" -> {
                val raw = row.optJSONArray("children") ?: return null
                if (properties != setOf("children") || raw.length() > 64) return null
                CardBasicNode(type, raw.cardStrings())
            }
            "Card" -> {
                if (properties != setOf("child")) return null
                CardBasicNode(type, listOf(row.text("child")))
            }
            "Divider" -> {
                val axis = if (row.has("axis")) row.text("axis") else "horizontal"
                if (axis !in setOf("horizontal", "vertical") || properties.any { it != "axis" }) return null
                CardBasicNode(type, variant = axis)
            }
            "Text" -> {
                val variant = if (row.has("variant")) row.text("variant") else "body"
                if (variant !in setOf("body", "caption") || properties.any { it !in setOf("text", "variant") }) {
                    return null
                }
                val value = when (val raw = row.opt("text")) {
                    is String -> {
                        if (raw.length > 4000) return null
                        budget += raw.length
                        raw
                    }
                    is JSONObject -> {
                        val path = raw.text("@path")
                        if (raw.length() != 1 || !path.startsWith("/")) return null
                        bindings?.opt(path.drop(1)) as? String ?: return null
                    }
                    else -> return null
                }
                CardBasicNode(type, text = value, variant = variant)
            }
            else -> return null
        }
        if (budget > 16_384) return null
        nodes[name] = node
    }
    val pending = ArrayDeque(listOf("root"))
    val visited = mutableSetOf<String>()
    while (pending.isNotEmpty()) {
        val name = pending.removeLast()
        if (!visited.add(name)) return null
        pending.addAll(nodes[name]?.children ?: return null)
    }
    return CardBasicSurface(id, nodes).takeIf { visited.size == nodes.size }
}

@Composable
private fun BasicNode(surface: CardBasicSurface, name: String) {
    val node = surface.nodes.getValue(name)
    when (node.type) {
        "Column" -> Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
            node.children.forEach { BasicNode(surface, it) }
        }
        "Row" -> Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
            node.children.forEach { BasicNode(surface, it) }
        }
        "Card" -> NessieCard { BasicNode(surface, node.children.single()) }
        "Divider" -> NessieDivider()
        "Text" -> NessieText(node.text,
            role = if (node.variant == "caption") NessieTextRole.Caption else NessieTextRole.Body)
    }
}

/** The products Nessie names; anything else is an integration, never its raw slug. */
private fun productName(slug: String, t: PageCopy): String = when (slug) {
    "deep-water" -> "Deep Water"
    "deeptest" -> "DeepTest"
    "buildme" -> "buildme.live"
    "deepsignal" -> "DeepSignal"
    else -> t("Integration")
}

@Composable
internal fun CardIntegrations(card: ConversationCard) {
    val entries = remember(card.message) { card.metadata.rows("uiCards") }
    var examined = 0
    val shown = mutableSetOf<String>()
    entries.forEach { raw ->
        if (raw.has("version") || raw.has("createSurface")) {
            if (++examined <= 32 && shown.size < 4) {
                val basic = remember(raw) { readBasicCard(raw) }
                if (basic == null) NessieNotice(card.t("This card is unavailable."))
                else if (shown.add(basic.id)) BasicNode(basic, "root")
            }
        } else if (raw.text("title").isNotBlank()) {
            val props = raw
            val status = raw.text("status")
            NessieCard {
                NessieCardHeader(raw.text("title"), eyebrow = productName(raw.text("productSlug"), card.t),
                    status = when (status) {
                        "completed" -> card.t("Completed")
                        "failed" -> card.t("Failed")
                        "warning" -> card.t("Warning")
                        "running" -> card.t("Running")
                        "queued" -> card.t("Queued")
                        "needs_setup" -> card.t("Needs setup")
                        "idle" -> card.t("Idle")
                        else -> null
                    })
                CardText(props.text("summary"))
                props.rows("fields").forEach { NessieListRow(title = it.text("label"), subtitle = it.text("value")) }
                props.rows("actions").forEach { action ->
                    val href = action.text("href")
                    if (href.startsWith("https://", ignoreCase = true) ||
                        raw.text("kind") in setOf("project_board", "security_review") &&
                        Regex("/channels/[A-Za-z0-9_-]+").matches(href)) {
                        CardLink(card.session, action.text("label"), href)
                    }
                }
            }
        }
    }
}
