package works.nessie.chat

import org.json.JSONObject

internal fun devMergeT3History(previous: JSONObject, next: JSONObject): JSONObject {
    val primary = t3HistoryFields.firstOrNull { next.rows(it).isNotEmpty() } ?: return next
    val fresh = next.rows(primary)
    val overlap = previous.rows(primary).indexOfFirst { devItemKey(it) == devItemKey(fresh.first()) }
    if (overlap < 0) {
        if (!next.optBoolean("hasMoreHistory") || previous.rows(primary).isEmpty()) return next
        val gap = JSONObject()
        for (field in t3HistoryFields) {
            val rows = next.rows(field)
            rows.firstOrNull()?.let { gap.put(field, devItemKey(it)) }
            val inheritedFence = previous.obj("historyGap").text(field + "Fence")
            val fence = inheritedFence.ifBlank { previous.obj("historyGap").text(field) }
            if (fence.isNotBlank()) gap.put(field + "Fence", fence)
            next.put(field, devJoin(previous.rows(field), rows))
        }
        return next.put("historyGap", gap).put("retainedHistoryCursor",
            previous.opt("retainedHistoryCursor") ?: previous.opt("historyCursor"))
    }
    if (!next.optBoolean("hasMoreHistory")) return next
    for (field in t3HistoryFields) {
        val rows = next.rows(field)
        val first = rows.firstOrNull()?.let(::devItemKey) ?: continue
        val old = previous.rows(field)
        val index = old.indexOfFirst { devItemKey(it) == first }
        if (index >= 0) next.put(field, devJoin(old.take(index), rows))
    }
    return next.put("historyCursor", previous.opt("historyCursor"))
        .put("hasMoreHistory", previous.optBoolean("hasMoreHistory"))
        .put("historyGap", previous.opt("historyGap"))
        .put("retainedHistoryCursor", previous.opt("retainedHistoryCursor"))
}

private val t3HistoryFields = listOf("items", "messages")

internal fun devJoinT3History(current: JSONObject, page: JSONObject): JSONObject {
    val updated = JSONObject(current.toString())
    val gap = current.obj("historyGap")
    val nextGap = JSONObject()
    val primary = t3HistoryFields.firstOrNull { gap.text(it).isNotBlank() }
    var bridged = false
    for (field in t3HistoryFields) {
        val rows = current.rows(field)
        val incoming = page.rows(field)
        val boundary = gap.text(field)
        val index = rows.indexOfFirst { devItemKey(it) == boundary }.coerceAtLeast(0)
        val prefix = rows.take(index)
        val suffix = rows.drop(index)
        val incomingKeys = incoming.map(::devItemKey).toSet()
        val fence = gap.text(field + "Fence")
        val fenceIndex = prefix.indexOfFirst { devItemKey(it) == fence }
        val contiguous = if (fenceIndex < 0) prefix else prefix.take(fenceIndex)
        if (field == primary) bridged = contiguous.any { devItemKey(it) in incomingKeys }
        if (fence.isNotBlank()) nextGap.put(field + "Fence", fence)
        val merged = prefix.filterNot { devItemKey(it) in incomingKeys } + incoming + suffix
        updated.put(field, devJoin(emptyList(), merged))
        if (boundary.isNotBlank()) nextGap.put(field, incoming.firstOrNull()?.let(::devItemKey) ?: boundary)
    }
    val nextCursor = page.text("nextCursor").takeIf { page.optBoolean("hasMoreHistory") }.orEmpty()
    val cursor = if (bridged) current.text("retainedHistoryCursor") else nextCursor
    updated.put("historyCursor", cursor).put("hasMoreHistory", cursor.isNotBlank())
    if (primary != null && !bridged && nextCursor.isNotBlank()) updated.put("historyGap", nextGap)
    else {
        updated.remove("historyGap")
        updated.remove("retainedHistoryCursor")
    }
    return updated
}
