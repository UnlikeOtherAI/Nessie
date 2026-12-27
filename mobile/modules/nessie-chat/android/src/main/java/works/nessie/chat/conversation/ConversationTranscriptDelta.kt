package works.nessie.chat

import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/**
 * Disk cache hydration, scrolled-view delta sync (`updatedSince` + `fromCreatedAt`),
 * and latest-page slice persistence for Android `ConversationTranscriptState`.
 * Mirrors iOS `ChatTranscriptStore.swift`.
 */
internal data class TranscriptSeed(
    val rows: List<JSONObject>, val parent: JSONObject?, val cursor: String, val syncAt: String,
) {
    fun applyTo(state: ConversationTranscriptState) {
        if (state.ready || state.withdrawn || state.rows.isNotEmpty()) return
        state.rows = rows
        state.parent = parent
        state.cursor = cursor
        state.deltaSyncAt = syncAt
        state.seeded = true
        state.ready = true
    }
}

internal fun transcriptSeed(
    session: PageSession, route: ConversationRoute, memoryOnly: Boolean,
): TranscriptSeed? {
    if (!session.allowsDeltaCache) return null
    fun record(path: String) = if (memoryOnly) NativeReadCache.shared.memoryRecord(session.cacheScope, path)
        else session.cachedRecord(path)
    val base = "${route.threadApi}/messages"
    val cached = record(conversationQuery(base, "rootMessageId" to route.root)) ?: return null
    val response = runCatching { JSONObject(cached.json) }.getOrNull() ?: return null
    val parent = if (route.root.isEmpty()) null else record("$base/${segment(route.root)}")?.let {
        runCatching { JSONObject(it.json).obj("data").optJSONObject("message") }.getOrNull()
    }
    val meta = response.obj("meta")
    return TranscriptSeed(conversationMerge(response.rows("data")), parent,
        if (meta.optBoolean("hasMore")) meta.text("nextCursor") else "", cached.syncAt.orEmpty())
}

internal suspend fun readTranscriptDeltaIfReady(
    state: ConversationTranscriptState,
    session: PageSession,
    route: ConversationRoute,
    admittedEpoch: Int,
): Boolean {
    if (state.fullResync || state.deltaSyncAt.isEmpty()) return false
    val base = "${route.threadApi}/messages"
    val oldest = state.rows.firstOrNull()?.text("createdAt").orEmpty()
    val deltaPath = conversationQuery(
        base,
        "rootMessageId" to route.root,
        "updatedSince" to state.deltaSyncAt,
        "fromCreatedAt" to oldest,
    )
    val response = withContext(PageReadMode(forceNetwork = true)) { session.page(deltaPath) }
    val nextParent = if (route.root.isNotEmpty()) {
        withContext(PageReadMode(forceNetwork = true)) {
            session.get("$base/${segment(route.root)}").optJSONObject("message")
        }
    } else state.parent
    if (!state.isEpochCurrent(admittedEpoch)) return true
    if (response.obj("meta").optBoolean("hasMore")) {
        // Delta overflow (>200 changes): replace rows with fresh latest page + cursor so no hole forms.
        state.fullResync = true
        return false
    }
    val batch = response.rows("data")
    state.parent = nextParent
    if (batch.isNotEmpty()) {
        // Later group wins in conversationMerge: edited/deleted/reacted rows replace prior ones in place.
        state.rows = conversationMerge(state.rows, batch)
    }
    session.syncAt(deltaPath)?.takeIf { it.isNotEmpty() }?.let { state.deltaSyncAt = it }
    persistTranscriptLatestSlice(state, session, route, base)
    state.markDeltaApplied()
    return true
}

internal fun persistTranscriptLatestSlice(
    state: ConversationTranscriptState,
    session: PageSession,
    route: ConversationRoute,
    base: String,
) {
    if (!session.allowsDeltaCache) return
    val slice = state.rows.takeLast(40)
    val sliceHasMore = state.rows.size > slice.size || state.cursor.isNotEmpty()
    val sliceCursor = if (state.rows.size > slice.size) {
        slice.firstOrNull()?.let { "${it.text("createdAt")}|${it.id}" }.orEmpty()
    } else state.cursor
    val envelope = JSONObject()
        .put("data", JSONArray(slice))
        .put("meta", JSONObject()
            .put("hasMore", sliceHasMore)
            .put("nextCursor", sliceCursor.ifEmpty { JSONObject.NULL })
            .put("prevCursor", JSONObject.NULL))
    val path = conversationQuery(base, "rootMessageId" to route.root)
    NativeReadCache.shared.store(
        scope = session.cacheScope,
        generation = session.route.generation,
        path = path,
        json = envelope.toString(),
        syncAt = state.deltaSyncAt.ifEmpty { null },
    )
}
