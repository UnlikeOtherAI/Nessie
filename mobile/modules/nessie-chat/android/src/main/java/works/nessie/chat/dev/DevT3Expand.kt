package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject

// A deferred page is valid only for its original anchor and range in this thread.
internal fun devExpand(extras: JSONObject, row: JSONObject, cursor: String, response: JSONObject): JSONObject {
    val key = devItemKey(row)
    val extra = JSONObject(extras.obj(key).toString())
    if (cursor.isEmpty()) extra.put("body", response.obj("item"))
    else {
        val work = row.obj("item").obj("deferredWork")
        val previous = if (extra.text("initial") == work.text("cursor")) extra.rows("rows") else emptyList()
        val range = row.obj("item").optLong("ordinal")..work.optLong("lastOrdinal")
        val page = response.rows("items").filter {
            it.text("sourceThreadId") == row.text("sourceThreadId") &&
                !it.obj("item").isNull("ordinal") && it.obj("item").optLong("ordinal") in range
        }
        extra.put("initial", work.text("cursor")).put("next", response.opt("nextCursor"))
        extra.put("rows", JSONArray((previous + page).distinctBy(::devItemKey).sortedBy { it.obj("item").optLong("ordinal") }))
    }
    return JSONObject(extras.toString()).put(key, extra)
}

internal fun devExpandedRows(data: JSONObject, extras: JSONObject): List<JSONObject> {
    val primary = data.rows("items")
    if (extras.length() == 0) return primary
    val known = primary.map(::devItemKey).toMutableSet()
    return buildList {
        for (row in primary) {
            add(row)
            val initial = row.obj("item").obj("deferredWork").text("cursor")
            val extra = extras.obj(devItemKey(row))
            if (initial.isNotBlank() && initial == extra.text("initial")) {
                addAll(extra.rows("rows").filter { known.add(devItemKey(it)) })
            }
        }
    }
}
