package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject

/** Where one kind of Linear work goes. An empty board id asks the server for a new board. */
internal data class LinearDestination(val projectId: String, val boardId: String, val name: String) {
    fun body(): JSONObject = JSONObject()
        .put("projectId", projectId)
        .put("boardId", boardId.ifEmpty { JSONObject.NULL })
        .put("name", name)

    /** Takes the board a save created, only while this is still the new board that was sent. */
    fun adopting(sent: LinearDestination?, created: String): LinearDestination {
        val stillNew = boardId.isEmpty() && sent != null && sent.boardId.isEmpty() && sent.projectId == projectId
        return if (stillNew && created.isNotEmpty()) copy(boardId = created) else this
    }
}

/** One Linear project's route. A project no longer In Progress keeps its historical home. */
internal data class LinearRoute(
    val id: String,
    val title: String,
    val inactive: Boolean,
    val selected: Boolean,
    val destination: LinearDestination,
)

/** What one save sends. */
internal data class LinearBody(
    val aggregate: LinearDestination,
    val fallback: LinearDestination,
    val projectIds: List<String>?,
    val routes: List<Pair<String, LinearDestination>>,
) {
    fun json(): JSONObject = JSONObject()
        .put("aggregate", aggregate.body())
        .put("fallback", fallback.body())
        .put("projectIds", projectIds?.let { JSONArray(it) } ?: JSONObject.NULL)
        .put("projectRoutes", JSONArray(routes.map { (id, to) -> to.body().put("externalProjectId", id) }))
}

/** The setup as the person has it on screen, as `linear-board-draft.ts` holds it on the web. */
internal data class LinearDraft(
    val aggregate: LinearDestination,
    val fallback: LinearDestination,
    val routes: List<LinearRoute>,
    val wholeTeam: Boolean,
) {
    fun shows(route: LinearRoute) = route.inactive || wholeTeam || route.selected

    fun body() = LinearBody(
        aggregate, fallback,
        if (wholeTeam) null else routes.filter { it.selected }.map { it.id },
        routes.filter(::shows).map { it.id to it.destination },
    )

    /** Every destination has a project and a name, no board is used twice, and a selection selects something. */
    val isReady: Boolean
        get() {
            val sent = body()
            val all = listOf(sent.aggregate, sent.fallback) + sent.routes.map { it.second }
            val boards = all.map { it.boardId }.filter { it.isNotEmpty() }
            return sent.projectIds?.isEmpty() != true &&
                all.all { it.projectId.isNotEmpty() && it.name.isNotBlank() } &&
                boards.toSet().size == boards.size
        }

    fun update(id: String, change: (LinearRoute) -> LinearRoute) =
        copy(routes = routes.map { if (it.id == id) change(it) else it })

    /** The boards a save created, so the next save names them instead of creating them again. */
    fun adopting(sent: LinearBody, saved: JSONObject): LinearDraft {
        val created = saved.rows("projectRoutes").associateBy { it.text("externalProjectId") }
        val was = sent.routes.toMap()
        return copy(
            aggregate = aggregate.adopting(sent.aggregate, saved.text("aggregateBoardId")),
            fallback = fallback.adopting(sent.fallback, saved.obj("fallback").text("boardId")),
            routes = routes.map { route ->
                val board = created[route.id]?.text("boardId").orEmpty()
                route.copy(destination = route.destination.adopting(was[route.id], board))
            },
        )
    }

    companion object {
        val Empty = LinearDestination("", "", "").let { LinearDraft(it, it, emptyList(), true) }

        fun from(setup: JSONObject, projectId: String, aggregateName: String, fallbackName: String): LinearDraft {
            val config = setup.optJSONObject("configuration") ?: JSONObject()
            val boards = setup.rows("boards")
            fun destination(name: String, boardId: String): LinearDestination {
                val board = boards.firstOrNull { it.id == boardId }
                    ?: return LinearDestination(projectId, "", name)
                return LinearDestination(board.text("projectId"), board.id, board.text("name"))
            }
            val retained = config.rows("projectRoutes")
            val active = setup.rows("projects")
                .filter { !it.optBoolean("archived") && it.text("state") == "started" }
            val kept = retained.filter { route -> active.none { it.id == route.text("externalProjectId") } }
            val candidates = active.map { Triple(it.id, it.text("name"), false) } +
                kept.map { Triple(it.text("externalProjectId"), it.text("externalProjectName"), true) }
            val chosen = config.optJSONArray("projectIds")?.let { list ->
                (0 until list.length()).map { list.optString(it) }
            }
            return LinearDraft(
                aggregate = destination(aggregateName, config.text("aggregateBoardId")),
                fallback = destination(fallbackName, config.obj("fallback").text("boardId")),
                routes = candidates.map { (id, name, inactive) ->
                    val saved = retained.firstOrNull { it.text("externalProjectId") == id }
                    LinearRoute(
                        id, name, inactive, chosen?.contains(id) ?: true,
                        destination(name, saved?.text("boardId").orEmpty()),
                    )
                },
                wholeTeam = chosen == null,
            )
        }
    }
}
