package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.NessieFeedback
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessiePressable

private val decisions = mapOf("accept" to "approve", "acceptForSession" to "approveSession", "cancel" to "dismiss")

private fun value(option: JSONObject) = option.text("value").ifEmpty { option.text("label") }

/** A session waits for an answer: T3 puts the question on a card above the composer. */
@Composable
internal fun T3RequestCard(model: T3SessionModel, item: JSONObject) {
    val session = model.session
    val request = t3Request(item)
    val kind = item.text("type")
    val answers = remember(request) { mutableStateMapOf<String, List<String>>() }
    var feedback by remember(request) { mutableStateOf("") }
    val shape = RoundedCornerShape(20.dp)
    Column(Modifier.fillMaxWidth().background(T3Ink.Grouped.color, shape).border(1.dp, T3Ink.Border.color, shape)
        .padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        T3Text(session.dev("t3Session.requests." + when (kind) {
            "approval_request" -> "approvalTitle"
            "secret_request" -> "secretTitle"
            else -> "questionTitle"
        }).uppercase(session.copy.locale), size = T3Size.Tiny, weight = FontWeight.Bold, ink = T3Ink.Muted)
        Column(Modifier.heightIn(max = 220.dp).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(8.dp)) {
            when (kind) {
                "approval_request" -> {
                    T3Text(item.text("prompt"))
                    if (item.text("reason").isNotEmpty()) T3Text(item.text("reason"), size = T3Size.Small,
                        ink = T3Ink.Warning)
                    T3Field(session.dev("t3Session.requests.feedbackPlaceholder"), feedback) { feedback = it }
                }
                // A secret is typed where it is kept: in T3 Code on the computer.
                "secret_request" -> {
                    T3Text(item.text("label"), size = T3Size.Title, weight = FontWeight.Bold)
                    if (item.text("reason").isNotEmpty()) T3Text(item.text("reason"), ink = T3Ink.Muted)
                }
                else -> for (question in item.rows("questions")) T3Question(session, question,
                    answers[question.id].orEmpty()) { answers[question.id] = it }
            }
        }
        val body = { type: String -> cardJson("kind" to type, "requestId" to request) }
        when (kind) {
            "approval_request" -> {
                val options = item.rows("options")
                val codes = options.map { it.text("decision") }
                    .ifEmpty { listOf("accept", "acceptForSession", "decline") }
                for (code in codes) {
                    val label = options.firstOrNull { it.text("decision") == code }?.text("label").orEmpty()
                        .ifEmpty { session.devWord("t3Session.requests", decisions[code] ?: code) }
                    val ink = if (code == "decline") T3Ink.Danger else T3Ink.Foreground
                    T3Wide(label, ink, code == "accept", !model.busy) {
                        model.respond(body("respond").put("decision", code)
                            .apply { if (feedback.isNotEmpty()) put("feedback", feedback) })
                    }
                }
            }
            "secret_request" -> Unit
            else -> {
                T3Wide(session.dev("t3Session.requests.submit"), T3Ink.Foreground, true, !model.busy) {
                    val values = JSONObject()
                    for (question in item.rows("questions")) {
                        val chosen = answers[question.id].orEmpty()
                        if (question.optBoolean("multiSelect")) values.put(question.id, JSONArray(chosen))
                        else chosen.firstOrNull()?.let { values.put(question.id, it) }
                    }
                    model.respond(body("respond").put("answers", values))
                }
                T3Wide(session.dev("t3Session.requests.dismiss"), T3Ink.Foreground, false, !model.busy) {
                    model.respond(body("dismiss"))
                }
            }
        }
    }
}

@Composable
private fun T3Question(
    session: PageSession, question: JSONObject, chosen: List<String>, choose: (List<String>) -> Unit,
) {
    val several = question.optBoolean("multiSelect")
    val options = question.rows("options")
    if (question.text("header").isNotEmpty()) T3Text(question.text("header"), size = T3Size.Small,
        weight = FontWeight.Medium, ink = T3Ink.Muted)
    T3Text(question.text("question"), size = T3Size.Body, weight = FontWeight.Bold)
    if (options.isNotEmpty()) Column(Modifier.clip(RoundedCornerShape(14.dp)).background(T3Ink.Card.color)) {
        options.forEachIndexed { index, option ->
            val value = value(option)
            val edge = T3Ink.Hairline.color
            NessiePressable({
                choose(if (!several) listOf(value) else if (value in chosen) chosen - value else chosen + value)
            }, Modifier.fillMaxWidth().drawBehind {
                if (index > 0) drawLine(edge, Offset.Zero, Offset(size.width, 0f), 1.dp.toPx())
            }, NessieFeedback.Fade, isSelected = value in chosen) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        T3Text(option.text("label"), weight = FontWeight.Medium)
                        if (option.text("description").isNotEmpty()) T3Text(option.text("description"),
                            size = T3Size.Small, ink = T3Ink.Muted)
                    }
                    Box(Modifier.alpha(if (value in chosen) 1f else 0f)) {
                        T3Icon(NessieIconName.Check, 18.dp, T3Ink.Primary)
                    }
                }
            }
        }
    }
    if (several && options.isNotEmpty()) return
    val typed = chosen.firstOrNull().orEmpty().takeUnless { words -> options.any { value(it) == words } }.orEmpty()
    T3Field(session.dev("t3Session.requests.answerPlaceholder"), typed) {
        choose(if (it.isEmpty()) emptyList() else listOf(it))
    }
}

@Composable
private fun T3Field(hint: String, value: String, write: (String) -> Unit) {
    BasicTextField(value, write, Modifier.fillMaxWidth().background(T3Ink.Card.color, RoundedCornerShape(12.dp))
        .padding(horizontal = 12.dp, vertical = 10.dp), maxLines = 4,
        textStyle = t3Style(T3Size.Label.letters, T3Size.Label.line).copy(color = T3Ink.Foreground.color),
        cursorBrush = SolidColor(T3Ink.Primary.color), decorationBox = { field ->
            Box {
                if (value.isEmpty()) T3Text(hint, ink = T3Ink.Muted, maxLines = 1)
                field()
            }
        })
}

@Composable
private fun T3Wide(title: String, ink: T3Ink, solid: Boolean, enabled: Boolean, press: () -> Unit) {
    val ground = if (solid) T3Ink.Foreground else if (ink == T3Ink.Danger) T3Ink.DangerSoft else T3Ink.Card
    NessiePressable(press, Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(CircleShape).background(ground.color),
        NessieFeedback.Fade, enabled, contentAlignment = Alignment.Center) {
        T3Text(title, weight = FontWeight.Medium, ink = if (solid) T3Ink.Screen else ink, align = TextAlign.Center)
    }
}
