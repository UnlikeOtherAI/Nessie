package works.nessie.chat

import org.json.JSONObject

/** A product's own assistant, pinned in Direct messages as the web's `useSidebarDms` pins it. */
internal data class ProductAssistant(
    val slug: String,
    val label: String,
    val glyph: String,
    val room: JSONObject,
)

/** Whether a surface's requirements hold for the live product, every clause ANDed (`collectProductSurfaces`). */
private fun JSONObject.meets(requires: JSONObject): Boolean {
    if (requires.optBoolean("linked") && obj("accountLink").text("status") != "linked") return false
    if (requires.optBoolean("teamEnabled") && !obj("teamEnablement").optBoolean("enabled")) return false
    val capability = requires.text("capability")
    if (capability.isNotEmpty()) {
        val held = optJSONArray("capabilities")?.let { (0 until it.length()).map(it::optString) }.orEmpty()
        if (capability !in held) return false
    }
    return !requires.optBoolean("connectorActive") || obj("mcpInstallation").text("lifecycleState") == "active"
}

/**
 * The product assistants that are live and already have their room: the product's external-agent channel, found by the
 * product's name as the web finds it. One whose room is not set up yet does not appear.
 */
internal fun productAssistants(products: List<JSONObject>, rooms: List<JSONObject>): List<ProductAssistant> =
    products.flatMap { product ->
        product.rows("surfaces").filter { it.text("type") == "chat_assistant" && product.meets(it.obj("requires")) }
            .mapNotNull { surface ->
                val room = rooms.firstOrNull {
                    it.text("systemChannelType") == "external_agent" && it.text("label") == product.text("name")
                } ?: return@mapNotNull null
                val label = surface.text("label")
                ProductAssistant(surface.text("productSlug").ifEmpty { product.text("slug") }, label,
                    surface.text("iconGlyph").ifEmpty { label.take(1).uppercase() }, room)
            }
    }

/** How long a person's conversation outlives the last thing said in it, as on the web (`DM_QUIET_DAYS`). */
private const val QUIET_DAYS = 14L

/**
 * Whether a conversation belongs in Direct messages, as the web decides it (`sidebar-dm-lists.ts`): the list shows
 * conversations, not a directory. A group and the viewer's own are always there. Anybody else's is there once it
 * holds a message, and from then on for a product's assistant, Nessie Support and every agent, whose conversation
 * is also the agent's doorway; for a person only while it is the one on screen, has something unread, or was
 * spoken in within fourteen days.
 */
internal fun JSONObject.listedInDirectMessages(
    unread: Int, viewer: String, onScreen: String, now: Long,
): Boolean = when {
    id == onScreen || optBoolean("isGroupDm") || text("dmUserId") == viewer -> true
    text("dmUserId").isEmpty() -> text("lastMessageAt").isNotEmpty()
    unread > 0 -> true
    else -> parseTime(text("lastMessageAt"))?.let { now - it.time < QUIET_DAYS * 86_400_000 } == true
}
