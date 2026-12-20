package works.nessie.chat

/** Only the visible queue of the selected team is retained between list and detail.
 * A direct link can rebuild it from the same criteria. No drafts or credentials here. */
internal object OutboxOrder {
    private var selection = ""
    private var order = emptyList<String>()

    private fun key(route: PageRoute, path: String) = route.preferenceKey(route.generation + "|" + path)
    @Synchronized fun remember(route: PageRoute, path: String, ids: List<String>) {
        selection = key(route, path)
        order = ids.filter(String::isNotBlank).distinct()
    }
    @Synchronized fun matches(route: PageRoute, path: String) = selection == key(route, path)
    @Synchronized fun clear() { selection = ""; order = emptyList() }
    @Synchronized fun adjacent(route: PageRoute, path: String, id: String): String? {
        if (!matches(route, path)) return null
        val index = order.indexOf(id)
        if (index < 0) return order.firstOrNull()
        order = order - id
        return order.getOrNull(index) ?: order.lastOrNull()
    }
}
