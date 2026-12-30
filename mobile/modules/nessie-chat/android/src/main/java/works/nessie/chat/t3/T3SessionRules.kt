package works.nessie.chat

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/** Asks T3's own rules, which the app's JavaScript runs (`mobile/src/core/services/t3-sessions.ts`). */
internal suspend fun <T : Any> T3SessionModel.ask(
    kind: String, fields: Map<String, Any> = emptyMap(), more: Map<String, Any> = emptyMap(),
    written: Map<String, String> = emptyMap(), read: (Any) -> T?,
): T? {
    val request = JSONObject(more).put("selection", selection?.json ?: JSONObject.NULL)
        .put("stored", stored?.json ?: JSONObject.NULL).put("stars", JSONObject(stars.toMap()))
    detail?.obj("thread")?.text("projectId")?.takeIf(String::isNotEmpty)?.let { request.put("project", it) }
    if (runtimeMode.isNotEmpty()) request.put("runtimeMode", runtimeMode)
    val ask = JSONObject(fields).put("kind", kind).put("locale", session.copy.locale.toLanguageTag())
        .put("request", request)
    // A long session is more than a megabyte of JSON, so it is written once, away from the main thread.
    val json = withContext(Dispatchers.Default) {
        val large = written.entries.joinToString("") { (name, value) -> ",\"$name\":$value" }
        "{\"action\":\"session\",\"screen\":\"$screen\",\"ask\":" + ask.toString().dropLast(1) + large + "}}"
    }
    return DrawingReader.exchange(json, read)
}

/** Draws again after a change. Changes that come while it draws are drawn together afterwards. */
internal fun T3SessionModel.draw() {
    redraw = true
    if (isDrawing) return
    isDrawing = true
    scope.launch {
        try {
            while (redraw) {
                redraw = false
                drawOnce()
            }
        } finally {
            isDrawing = false
        }
    }
}

private suspend fun T3SessionModel.drawOnce() {
    val data = detail ?: return
    val epoch = accessEpoch
    val opened = extras
    val cursor = if (data.optBoolean("hasMoreHistory")) data.text("historyCursor") else ""
    try {
        val rows = withContext(Dispatchers.Default) { devExpandedRows(data, opened) }
        val (content, models) = withContext(Dispatchers.Default) {
            cardJson("items" to JSONArray(rows), "runs" to JSONArray(data.rows("runs")),
                "messages" to JSONArray(data.rows("messages")), "environmentId" to data.text("environmentId")).toString() to
                cardJson("catalog" to data.optJSONObject("catalog"),
                    "providers" to JSONArray(data.rows("providers"))).toString()
        }
        val fields = mapOf("open" to JSONArray(open.sorted()), "sent" to JSONArray(sent))
        val changed = buildMap {
            if (content != drawnDetail) put("detail", content)
            if (models != drawnModels) put("models", models)
        }
        val read = { value: Any -> (value as? JSONObject)?.let(::T3Drawing) }
        // Null when the rules hold nothing of this screen, as after a new start of JavaScript.
        val answer = ask("rows", fields, written = changed, read = read)
            ?: ask("rows", fields, written = mapOf("detail" to content, "models" to models), read = read)
        if (answer == null || epoch != accessEpoch) return
        drawnDetail = content
        if (drawnModels != models) catalogVersion++
        drawnModels = models
        items = rows.associateBy(::devItemKey)
        if (drawing == answer) keeper.release() else {
            keeper.show(answer.rows)
            drawing = answer
            T3Drawings[key] = answer
        }
        drawnCursor = cursor
        drawFailed = false
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: DrawingFailure) {
        if (epoch != accessEpoch) return
        drawnDetail = ""
        drawnModels = ""
        if (drawing == null) drawFailed = true
    }
}

internal suspend fun T3SessionModel.picker(rail: String?, query: String, toggled: Set<String>): T3Picker? = quietly {
    val more = buildMap<String, Any> {
        put("query", query)
        put("toggled", JSONArray(toggled.sorted()))
        if (rail != null) put("rail", rail)
    }
    if (!canSend) return@quietly null
    val read = { value: Any -> (value as? JSONObject)?.let(::T3Picker) }
    ask("picker", more = more, read = read) ?: run {
        // The first tap on a cached screen can arrive before the first draw in a new JavaScript session.
        val data = detail?.takeIf { canSend } ?: return@quietly null
        val models = cardJson("catalog" to data.optJSONObject("catalog"), "providers" to JSONArray(data.rows("providers")))
        ask("picker", mapOf("models" to models), more, read = read)
    }
}

internal suspend fun T3SessionModel.pick(key: String) {
    if (!canSend) return
    val epoch = accessEpoch
    val choice = quietly { ask("pick", mapOf("key" to key)) { it as? JSONObject } } ?: return
    if (canSend && epoch == accessEpoch) take(choice)
}

internal suspend fun T3SessionModel.setOption(id: String, value: Any) {
    if (!canSend) return
    val epoch = accessEpoch
    val choice = quietly { ask("option", mapOf("id" to id, "value" to value)) { it as? JSONObject } } ?: return
    if (canSend && epoch == accessEpoch) take(choice)
}

/** T3 gives the session another model of the same account at once. Another account waits for the next message. */
private fun T3SessionModel.take(choice: JSONObject) {
    val chosen = T3Selection(choice.obj("selection"))
    picked = chosen.takeUnless { it == stored }
    pickedMode = choice.text("runtimeMode").takeUnless { it == detail?.obj("thread")?.text("runtimeMode") }.orEmpty()
    draw()
    if (!choice.optBoolean("save") || !canSend || picked == null) return
    val body = cardJson("provider" to chosen.instance, "model" to chosen.model)
    if (chosen.options.isNotEmpty()) body.put("options", chosen.optionList)
    // A choice that could not be saved stays here and goes with the next message.
    val epoch = accessEpoch
    scope.launch {
        if (!canSend || epoch != accessEpoch) return@launch
        val saved = quietly { session.exchange("$path/model", "PUT", body).obj("data") }
        if (saved?.optBoolean("saved") == true && epoch == accessEpoch) actions.refresh()
    }
}

internal fun T3SessionModel.star(key: String) {
    if (!canSend || key in savingStars) return
    savingStars = savingStars + key
    val epoch = accessEpoch
    scope.launch {
        try {
            val changes = quietly { ask("star", mapOf("key" to key)) { it as? JSONArray } }?.rows().orEmpty()
            val first = changes.firstOrNull() ?: return@launch
            if (!canSend || epoch != accessEpoch) return@launch
            if (trouble == session.dev("t3Session.errors.favoriteFailed")) trouble = null
            stars = stars + (key to first.optBoolean("favorite"))
            val saved = quietly { session.post("$path/favorites", cardJson("changes" to JSONArray(changes))) }
            if (epoch != accessEpoch) return@launch
            if (saved?.optBoolean("saved") == true) actions.refresh()
            else {
                stars = stars - key
                trouble = session.dev("t3Session.errors.favoriteFailed")
            }
        } finally {
            if (epoch == accessEpoch) savingStars = savingStars - key
        }
    }
}

/** For a question that may go unanswered: what was there stays, and the next change asks again. */
internal suspend fun <T> quietly(run: suspend () -> T?): T? = try {
    run()
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (_: PageFailure) {
    null
} catch (_: DrawingFailure) {
    null
}
