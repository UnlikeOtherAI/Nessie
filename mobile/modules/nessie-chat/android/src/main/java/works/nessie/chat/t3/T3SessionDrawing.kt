package works.nessie.chat

import androidx.compose.runtime.Immutable
import org.json.JSONArray
import org.json.JSONObject

internal fun JSONObject.t3Marks(name: String) = rows(name).map(::T3Mark)
private fun JSONObject.t3Mark(name: String) = optJSONObject(name)?.let(::T3Mark)

/** One line of a session, as T3's own rules work it out (`packages/t3-feed/src/rows.ts`). [kind] says which. */
@Immutable
internal class T3Row(private val json: JSONObject) {
    private val said = json.toString()
    val id = json.id
    val kind = json.text("kind")
    val label = json.text("label")
    val text = json.text("text")
    val at = json.text("at")
    val icon = json.text("icon")
    val tone = json.text("tone")
    val run = json.text("run")
    val group = json.text("group")
    val item = json.text("item")
    val thread = json.text("thread")
    val open = json.optBoolean("open")
    val live = json.optBoolean("live")
    val failed = json.optBoolean("failed")
    val files = json.cardStrings("files")
    val loads = json.cardStrings("loads")
    val from = json.t3Marks("from")
    val to = json.t3Mark("to")
    /** What a list holds, and the box it scrolls in. */
    val rows: List<T3Row> = json.rows("rows").map(::T3Row)
    val box = json.text("box")
    /** The files [text] names. */
    val paths = json.t3Files()

    /** What only one or two kinds of row carry. */
    operator fun get(name: String): String = json.text(name)
    fun yes(name: String): Boolean = json.optBoolean(name)

    override fun equals(other: Any?) = other is T3Row && other.said == said
    override fun hashCode() = said.hashCode()
}

/** The words on the session's own controls, in T3's translations. */
@Immutable
internal data class T3Labels(
    val ask: String, val copied: String, val copy: String, val end: String, val less: String, val more: String,
    val quiet: String, val share: String, val speak: String, val stop: String, val thread: String, val agentList: String,
) {
    constructor(json: JSONObject) : this(
        json.text("ask"), json.text("copied"), json.text("copy"), json.text("end"), json.text("less"),
        json.text("more"), json.text("quiet"), json.text("share"), json.text("speak"), json.text("stop"),
        json.text("thread"), json.text("agentList"),
    )
}

@Immutable
internal data class T3Drawing(
    val rows: List<T3Row>, val button: T3Mark, val labels: T3Labels, val agents: String, val agentRows: List<T3Row>,
    val threadLinks: List<String>,
) {
    constructor(json: JSONObject) : this(
        json.rows("rows").map(::T3Row), T3Mark(json.obj("button")), T3Labels(json.obj("labels")), json.text("agents"),
        json.rows("agentRows").map(::T3Row), json.cardStrings("threadLinks"),
    )
}

/** What an opened tool call shows under itself. [prose] is Markdown, the rest is code. */
@Immutable
internal data class T3WorkDetail(
    val prose: String, val command: String, val args: List<Pair<String, String>>, val output: String, val exit: Int?,
    val paths: Map<String, T3FileChip>,
) {
    constructor(json: JSONObject) : this(
        json.text("prose"), json.text("command"), json.rows("args").map { it.text("key") to it.text("text") },
        json.text("output"), (json.opt("exit") as? Number)?.toInt(), json.t3Files(),
    )
}

/** A minute of "Working for 1m 12s", one text a second. */
internal class T3Clock(json: JSONObject) {
    val from = json.optLong("from")
    val says = json.cardStrings("says")
}

/** The model picker as T3 lays it out: its tabs, the rows of the open tab and the model's options. */
@Immutable
internal class T3Picker(json: JSONObject) {
    class Tab(json: JSONObject) {
        val key = json.text("key")
        val label = json.text("label")
        val mark = json.t3Mark("mark")
    }

    class Row(json: JSONObject) {
        val id = json.id
        val kind = json.text("kind")
        val key = json.text("key")
        val label = json.text("label")
        val star = json.text("star")
        val detail = json.text("detail")
        val notice = json.text("notice")
        val selected = json.optBoolean("selected")
        val favorite = json.optBoolean("favorite")
        val enabled = json.optBoolean("enabled", true)
        val open = if (json.has("open")) json.optBoolean("open") else null
        val count = if (json.has("count")) json.optInt("count") else null
        val badges = json.cardStrings("badges")
        val mark = json.t3Mark("mark")
    }

    class Choice(json: JSONObject) {
        val id = json.id
        val label = json.text("label")
        val detail = json.text("detail")
        val selected = json.optBoolean("selected")
    }

    class Option(json: JSONObject) {
        val id = json.id
        val kind = json.text("kind")
        val label = json.text("label")
        val on = json.optBoolean("on")
        val value = json.text("value")
        val choices = json.rows("choices").map(::Choice)
    }

    val rail = json.text("rail")
    val tabs = json.rows("tabs").map(::Tab)
    val rows = json.rows("rows").map(::Row)
    val find = json.text("find")
    val stars = json.optBoolean("stars")
    val title = json.obj("options").text("title")
    val model = json.obj("options").text("model")
    val options = json.obj("options").rows("rows").map(::Option)
}

/** One line of the tree of a session's files. Only a folder whose contents are known has an [open]. */
@Immutable
internal class T3FileLine(json: JSONObject) {
    val id = json.id
    val name = json.text("name")
    val depth = json.optInt("depth")
    val icon = json.text("icon")
    val open = if (json.has("open")) json.optBoolean("open") else null
    val ignored = json.optBoolean("ignored")
}

/** A file the session changed. Only an opened one brings its [lines]; [more] offers those that are left. */
@Immutable
internal class T3ChangedFile(json: JSONObject) {
    class Line(json: JSONObject) {
        val kind = json.text("kind")
        val text = json.text("text")
        val at = if (json.has("at")) json.optInt("at") else null
    }

    val id = json.id
    val name = json.text("name")
    val folder = json.text("folder")
    val icon = json.text("icon")
    val added = json.optInt("added")
    val removed = json.optInt("removed")
    val lines = if (json.has("lines")) json.rows("lines").map(::Line) else null
    val more = json.text("more")
}

/** The account, the model and its options. Two that say the same are the same choice. */
internal data class T3Selection(val instance: String, val model: String, val options: Map<String, Any>) {
    constructor(json: JSONObject) : this(
        json.text("instanceId"), json.text("model"),
        json.rows("options").mapNotNull { option -> option.opt("value")?.let { option.id to it } }.toMap(),
    )

    val optionList: JSONArray get() = JSONArray(options.map { (id, value) -> cardJson("id" to id, "value" to value) })

    val json: JSONObject
        get() = cardJson("instanceId" to instance, "model" to model).apply {
            if (options.isNotEmpty()) put("options", optionList)
        }
}
