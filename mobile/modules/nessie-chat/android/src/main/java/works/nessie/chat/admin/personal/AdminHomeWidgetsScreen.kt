package works.nessie.chat

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import works.nessie.ui.*

private sealed interface OpenedWidget {
    data object Blank : OpenedWidget
    class Idea(val design: HomeWidgetDesign) : OpenedWidget
    class Own(val record: HomeWidgetRecord) : OpenedWidget
}

/**
 * Settings › Home Screen widgets (docs/standards/home-widgets.md): the widgets this person made in this team, ideas
 * to start from, and how one gets onto the Home Screen. `AdminHomeWidgetsScreen.swift` is the same screen.
 */
@Composable
internal fun AdminHomeWidgetsScreen(session: AdminSession) {
    val context = LocalContext.current
    val press = remember(context) { HomeWidgetPress(context) }
    val own = HomeWidgetLibrary.widgets(session.page.route)
    var ideas by remember { mutableStateOf(emptyList<HomeWidgetDesign>()) }
    var ideasFailed by remember { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    var opened by remember { mutableStateOf<OpenedWidget?>(null) }
    val language = session.page.copy.locale.toLanguageTag()
    LaunchedEffect(session, attempt) {
        ideasFailed = false
        try {
            val answer = session.envelope("${HomeWidgetStudio.ROOT}/starters?language=" + segment(language))
            ideas = withContext(Dispatchers.Default) {
                answer.rows("data").mapNotNull { HomeWidgetDesign.read(it.obj("design").toString()) }
            }
        } catch (closed: CancellationException) {
            throw closed
        } catch (_: Exception) {
            ideasFailed = ideas.isEmpty()
        }
    }
    AdminScreen(session.page, session.adminText("homeWidgets.title")) {
        AdminPersonalHint(session.adminText("homeWidgets.intro"))
        NessiePageMargin {
            NessieButton(
                session.adminText("homeWidgets.describe"), { opened = OpenedWidget.Blank },
                icon = NessieIconName.Sparkles, variant = NessieButtonVariant.Primary, fullWidth = true)
        }
        AdminPersonalProblem(HomeWidgetLibrary.problem?.let {
            session.adminText("homeWidgets.notConnected", "reason" to it)
        })
        if (own.isNotEmpty()) {
            NessieSection(
                title = session.adminText("homeWidgets.yours"), footer = session.adminText("homeWidgets.android.stays"),
                style = NessieSectionStyle.Plain,
            ) {
                NessiePageMargin {
                    NessiePictureGrid(own) { record, modifier ->
                        val kept = rememberKept(record)
                        WidgetTile(session, press, record.design, kept?.second, kept?.first, modifier) {
                            opened = OpenedWidget.Own(record)
                        }
                    }
                }
            }
            NessieSection(title = session.adminText("homeWidgets.add.title")) {
                for (step in listOf("hold", "find", "choose", "resize")) {
                    NessieListRow(session.adminText("homeWidgets.android.$step"), titleLines = 4)
                }
            }
        }
        NessieSection(
            title = session.adminText("homeWidgets.ideas"), footer = session.adminText("homeWidgets.ideasDetail"),
            style = NessieSectionStyle.Plain,
        ) {
            when {
                ideasFailed -> NessieErrorState(
                    session.adminText("homeWidgets.ideasFailed"), layout = NessieStateLayout.Inline,
                    onRetry = { attempt++ })
                ideas.isEmpty() -> NessieSpinner()
                else -> NessiePageMargin {
                    NessiePictureGrid(ideas) { idea, modifier ->
                        WidgetTile(session, press, idea, null, null, modifier) { opened = OpenedWidget.Idea(idea) }
                    }
                }
            }
        }
    }
    opened?.let { choice ->
        key(choice) {
            val scope = rememberCoroutineScope()
            val studio = remember {
                HomeWidgetStudio(
                    context, session.page, scope, (choice as? OpenedWidget.Own)?.record,
                    (choice as? OpenedWidget.Idea)?.design)
            }
            AdminHomeWidgetStudio(session, studio, press) { opened = null }
        }
    }
}

/** What the phone has of a widget: its picture and the values it last showed. */
@Composable
private fun rememberKept(record: HomeWidgetRecord): Pair<ImageBitmap?, HomeWidgetContent?>? {
    val context = LocalContext.current
    return produceState<Pair<ImageBitmap?, HomeWidgetContent?>?>(null, record) {
        value = withContext(Dispatchers.IO) {
            val store = HomeWidgetStore(context)
            HomeWidgetPress.picture(store.picture(record), TILE_PICTURE) to store.content(record)
        }
    }.value
}

private const val TILE_PICTURE = 512

/** A widget in the gallery, with the values it shows for this person now. */
@Composable
private fun WidgetTile(
    session: AdminSession, press: HomeWidgetPress, design: HomeWidgetDesign, content: HomeWidgetContent?,
    picture: ImageBitmap?, modifier: Modifier, open: () -> Unit,
) {
    var read by remember(design) { mutableStateOf<HomeWidgetContent?>(null) }
    LaunchedEffect(design) { read = HomeWidgetStudio.values(session.page, design) }
    NessiePressable(open, modifier, feedback = NessieFeedback.Fade, label = design.name) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(NessieSpace.s6),
        ) {
            AdminHomeWidgetPreview(press, design, read ?: content ?: design.sample, picture, HomeWidgetSize.Small)
            NessieText(design.name, role = NessieTextRole.Footnote, maxLines = 1, textAlign = TextAlign.Center)
        }
    }
}

/** A widget as the Home Screen draws it, scaled into the room it is given. */
@Composable
internal fun AdminHomeWidgetPreview(
    press: HomeWidgetPress, design: HomeWidgetDesign, content: HomeWidgetContent, picture: ImageBitmap?,
    size: HomeWidgetSize, modifier: Modifier = Modifier,
) {
    val face = remember(press, design, content, size) {
        press.face(design, content, HomeWidgetClock(System.currentTimeMillis()), size)
    }
    val isDark = NessieTheme.palette.isDark
    Canvas(
        modifier.fillMaxWidth().aspectRatio(size.width / size.height).clip(WidgetShape(size))
            .clearAndSetSemantics { contentDescription = face.scene.words },
    ) { press.draw(this, face, isDark, picture) }
}

/** The corners of a widget grow with it, so that a small preview looks like the large one. */
private data class WidgetShape(val widget: HomeWidgetSize) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline =
        RoundedCornerShape(size.width / widget.width * CORNER).createOutline(size, layoutDirection, density)

    private companion object {
        const val CORNER = 24f
    }
}
