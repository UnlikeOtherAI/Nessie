package works.nessie.chat

import org.json.JSONObject
import works.nessie.ui.NessieIconName

/** The written help of one screen. The app core writes it in the person's language, from the same source
 * as the web's help rail (admin/src/facades/page-help), so no help words are kept here. */
internal class PageHelp(val passages: List<Passage>, val guide: String) {
    class Point(val icon: NessieIconName?, val text: String)

    class Term(val term: String, val meaning: String)

    class Passage(
        val title: String, val text: List<String>, val points: List<Point>, val steps: List<String>,
        val after: List<String>, val terms: List<Term>,
    )

    companion object {
        fun of(wire: JSONObject) = PageHelp(wire.rows("passages").map { passage ->
            Passage(passage.text("title"), passage.words("text"),
                passage.rows("points").map { Point(menuIcon(it.text("icon")), it.text("text")) },
                passage.words("steps"), passage.words("after"),
                passage.rows("terms").map { Term(it.text("term"), it.text("meaning")) })
        }, wire.text("guide"))
    }
}

internal enum class AssistantView(val wire: String) {
    Help("help"), Chat("chat");

    companion object {
        fun of(wire: String) = entries.find { it.wire == wire }
    }
}

internal data class AssistantMessage(val id: Int, val mine: Boolean, val content: String)

/**
 * Help and the assistant as the app core has them (mobile/src/core/services/assistant-state.ts).
 * The core runs the conversation; the screens draw it and say what the person did.
 */
internal data class AssistantState(
    /** Another person or team has another conversation. */
    val session: String = "",
    val enabled: Boolean = false,
    val canTeach: Boolean = false,
    /** The screen in front: the owner of its session, or the address of its menu. */
    val front: String = "",
    val offered: Set<String> = emptySet(),
    val help: Map<String, PageHelp> = emptyMap(),
    /** What the sheet of the screen in front shows. Null: it is closed. */
    val open: AssistantView? = null,
    val messages: List<AssistantMessage> = emptyList(),
    val busy: Boolean = false,
    /** `credits`, `access`, `billing`, `service` or `connection`. */
    val failure: String = "",
    val candidate: String = "",
    val saving: Boolean = false,
    /** `saved` or `refused`. */
    val saved: String = "",
) {
    companion object {
        fun of(wire: String): AssistantState {
            val state = JSONObject(wire)
            val help = state.obj("help")
            return AssistantState(state.text("session"), state.optBoolean("enabled"), state.optBoolean("canTeach"),
                state.text("front"), state.words("offered").toSet(),
                help.keys().asSequence().associateWith { PageHelp.of(help.obj(it)) },
                AssistantView.of(state.text("open")),
                state.rows("messages").map {
                    AssistantMessage(it.optInt("id"), it.text("role") == "user", it.text("content"))
                },
                state.optBoolean("busy"), state.text("failure"), state.text("candidate"), state.optBoolean("saving"),
                state.text("saved"))
        }
    }
}
