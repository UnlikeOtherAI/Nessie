package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/**
 * A saved workflow: what starts it, then its steps in order, and under a classifier where each answer leads
 * (the web canvas draws the same, WorkflowTemplatePreviewCanvas.tsx).
 */
@Composable
internal fun CardWorkflowDiagram(card: ConversationCard, template: JSONObject) {
    val t = card.t
    val steps = template.obj("graph").rows("steps")
    fun typeName(type: String) = when (type) {
        "agent_task" -> t("Agent step")
        "tool" -> t("Tool step")
        "tool_call" -> t("Tool call")
        "transform" -> t("Transform")
        "environment_launch" -> t("Launch environment")
        "message_send" -> t("Send message")
        "trigger" -> t("Trigger")
        "classify" -> t("Classifier")
        else -> type.replace('_', ' ')
    }
    fun stepName(step: JSONObject) = step.text("title").trim().ifEmpty { typeName(step.text("type")) }
    val triggers = template.rows("triggers").mapIndexed { index, trigger ->
        val name = trigger.text("title").trim().ifEmpty { trigger.text("name").trim() }.ifEmpty {
            when (trigger.text("type").ifEmpty { trigger.text("sourceId") }) {
                "event" -> t("Event trigger")
                "interval" -> t("Interval trigger")
                "manual" -> t("Manual trigger")
                "scheduled" -> t("Scheduled trigger")
                "webhook" -> t("Webhook trigger")
                else -> t("Untitled trigger")
            }
        }
        DiagramNode("trigger-$index", name, "")
    }
    val nodes = steps.mapIndexed { index, step ->
        val type = typeName(step.text("type"))
        DiagramNode(step.id, "${index + 1}. ${stepName(step)}", if (step.text("title").isBlank()) "" else type)
    }
    val arrows = mutableListOf<NessieDiagramLink>()
    // Only a tree needs its connections said; a plain chain reads in its numbered order.
    val edges = mutableListOf<DiagramEdge>()
    if (steps.any { it.text("type") == "classify" }) {
        val last = mutableMapOf<String, JSONObject>()
        steps.forEach { step ->
            val branch = step.optJSONObject("branch")
            val path = branch?.let { "${it.text("step")}/${it.text("outcome")}" }.orEmpty()
            val previous = last[path]
            if (previous != null) {
                edges.add(DiagramEdge(previous.id, "→ ${stepName(step)}"))
                arrows.add(NessieDiagramLink(previous.id, step.id))
            } else if (branch != null) {
                val classifier = steps.firstOrNull { it.id == branch.text("step") }
                val outcome = classifier?.let { outcomeName(t, it.obj("input"), branch.text("outcome")) }.orEmpty()
                val lead = if (outcome.isEmpty()) "→" else "$outcome →"
                edges.add(DiagramEdge(branch.text("step"), "$lead ${stepName(step)}"))
                arrows.add(NessieDiagramLink(branch.text("step"), step.id, outcome))
            }
            last[path] = step
        }
        steps.firstOrNull()?.let { first -> triggers.forEach { arrows.add(NessieDiagramLink(it.id, first.id)) } }
    } else arrows.addAll(workflowArrows(triggers.map { it.id }, steps))
    val boxes = triggers.map { NessieDiagramNode(it.id, it.name, shape = NessieDiagramShape.Stadium) } +
        nodes.zip(steps) { node, step ->
            val asks = step.text("type") == "classify"
            NessieDiagramNode(node.id, node.name, node.detail,
                if (asks) NessieDiagramShape.Hexagon else NessieDiagramShape.Rounded)
        }
    CardDiagram(card.session, NessieDiagram(t("Workflow preview"), boxes, arrows), triggers + nodes, edges)
}

/** The arrows a person drew in the designer, or the one chain the saved order runs in. */
internal fun workflowArrows(triggers: List<String>, steps: List<JSONObject>): List<NessieDiagramLink> {
    val ids = triggers + steps.map { it.id }
    val drawn = steps.flatMap { step ->
        val targets = step.obj("input").obj("workflowDesigner").optJSONArray("outgoingNodeIds")
        List(targets?.length() ?: 0) { targets?.optString(it).orEmpty() }.filter { it in ids }
            .map { NessieDiagramLink(step.id, it) }
    }
    return drawn.ifEmpty { ids.zipWithNext { from, into -> NessieDiagramLink(from, into) } }
}

/** The words of one classifier answer (`listWorkflowClassifierOutcomes`); an id is never shown. */
private fun outcomeName(t: PageCopy, input: JSONObject, outcome: String): String = when (input.text("kind")) {
    "yes_no" -> if (outcome == "yes") t("Yes") else t("No")
    else -> (input.rows("options") + input.rows("bands")).firstOrNull { it.id == outcome }?.text("label")
        ?: if (outcome == "unsure") t("Not sure") else ""
}
