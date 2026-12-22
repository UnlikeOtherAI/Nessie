package works.nessie.chat

import org.json.JSONArray

internal const val SETTLEMENT_ROOT = "/finance/live/settlements"
private val settlementFields = listOf("settlementThrough", "settlementKnown", "settlementEffective")

internal class SettlementAddress(session: PageSession) {
    private val uri = session.uri
    val id = uri.pathSegments.getOrNull(3)?.lowercase()
    val client = uri.getQueryParameter("client")?.let(session::clientFilter)
    val bounds = settlementFields.zip(boundaryKeys).mapNotNull { (field, key) ->
        uri.getQueryParameter(field)?.let { key to it }
    }.toMap()
    val trail = JSONArray(uri.getQueryParameter("settlementTrail") ?: "[]").let { items ->
        require(items.length() <= 256)
        List(items.length()) { items.get(it) as String }
    }
    init {
        if (id == null) {
            val proposals = listOf("proposal", "applicationProposal")
            val allowed = settlementFields + proposals + listOf("client", "settlementTrail", "entityId")
            require(uri.path == SETTLEMENT_ROOT && uri.queryParameterNames.all { it in allowed } &&
                proposals.all { key -> uri.getQueryParameter(key)?.let(::financeId) != false })
        } else require(financeId(id) && uri.pathSegments.size == 4 && uri.queryParameterNames.all { it == "entityId" })
        require((bounds.size == 3 || (bounds.isEmpty() && trail.isEmpty())) && trail.all { it.length in 1..4096 } &&
            bounds.all { (key, value) -> validDocumentBound(key, value) } &&
            uri.queryParameterNames.all { uri.getQueryParameters(it).size == 1 })
    }
}

internal fun settlementAddress(client: String?, trail: List<String> = emptyList(), point: Map<String, String> = emptyMap()): String {
    val query = mutableMapOf("client" to client)
    if (point.isNotEmpty()) {
        query["settlementTrail"] = JSONArray(trail).toString()
        for ((field, key) in settlementFields.zip(boundaryKeys)) query[field] = point[key]
    }
    return clientsQuery(SETTLEMENT_ROOT, query)
}
