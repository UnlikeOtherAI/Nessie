package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.coerceAtLeast
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import works.nessie.ui.*

private enum class StudioQuestion { Leave, Delete }

/** Where a widget is made: it stands above, and below it the person says what they want in their own words. */
@Composable
internal fun AdminHomeWidgetStudio(
    session: AdminSession, studio: HomeWidgetStudio, press: HomeWidgetPress, close: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var question by remember { mutableStateOf<StudioQuestion?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    var isSaving by remember { mutableStateOf(false) }
    val canPin = remember(context) { HomeWidgetLibrary.canPin(context) }
    LaunchedEffect(studio) { studio.open() }
    DisposableEffect(studio) { onDispose { studio.stop() } }

    fun change(run: suspend () -> Unit) {
        if (isSaving) return
        isSaving = true
        problem = null
        scope.launch {
            try {
                run()
            } catch (gone: CancellationException) {
                throw gone
            } catch (error: Exception) {
                problem = session.errorMessage(error)
            }
            isSaving = false
        }
    }
    // A new one stays open to be put on the Home Screen, where the launcher lets an app ask for that.
    val save = NessieSheetAction(
        session.adminText("homeWidgets.studio.save"), enabled = studio.isChanged && !studio.isWorking,
        isLoading = isSaving,
    ) {
        change {
            val isNew = studio.record == null
            studio.save(session.viewer.teamName)
            if (!isNew || !canPin) close()
        }
    }
    // An idea nobody touched has nothing to lose.
    fun leave() {
        if (studio.isWorking || studio.isChanged && studio.messages.isNotEmpty()) question = StudioQuestion.Leave
        else close()
    }
    NessieSheet(
        studio.design?.name ?: session.adminText("homeWidgets.studio.new"), isPresented = true, onClose = ::leave,
        size = NessieSheetSize.Large, scrolls = false,
        confirm = save.takeIf { studio.record == null || studio.isChanged },
    ) {
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
            val most = maxHeight * 0.45f
            Column(Modifier.widthIn(max = NessieSize.readableWidth).fillMaxWidth()) {
                studio.design?.let { StudioFace(session, studio, press, it, most) }
                val record = studio.record
                if (record != null && !studio.isChanged && !studio.isWorking && canPin) {
                    NessiePageMargin {
                        NessieButton(
                            session.adminText("homeWidgets.android.pin"), { HomeWidgetLibrary.pin(context, record) },
                            icon = NessieIconName.Dashboard, variant = NessieButtonVariant.Primary, fullWidth = true)
                    }
                }
                StudioConversation(session, studio, problem) { question = StudioQuestion.Delete }
                StudioComposer(session, studio)
            }
        }
    }
    NessieConfirm(
        question == StudioQuestion.Leave, session.adminText("homeWidgets.studio.leave"),
        session.adminText("homeWidgets.studio.discard"), session.adminText("homeWidgets.studio.stay"),
        onConfirm = close, onDismiss = { question = null },
        message = session.adminText("homeWidgets.studio.leaveDetail"))
    NessieConfirm(
        question == StudioQuestion.Delete, session.adminText("homeWidgets.studio.deleteAsk"),
        session.adminText("homeWidgets.studio.delete"), session.adminText("homeWidgets.studio.stay"),
        onConfirm = {
            question = null
            studio.record?.let { record ->
                change {
                    HomeWidgetLibrary.remove(context, session.page, record)
                    close()
                }
            }
        },
        onDismiss = { question = null }, message = session.adminText("homeWidgets.android.deleteDetail"))
}

@Composable
private fun StudioFace(
    session: AdminSession, studio: HomeWidgetStudio, press: HomeWidgetPress, design: HomeWidgetDesign, most: Dp,
) {
    var size by remember { mutableStateOf(HomeWidgetSize.Small) }
    val isTablet = LocalConfiguration.current.smallestScreenWidthDp >= TABLET
    val sizes = HomeWidgetSize.entries.filter { it != HomeWidgetSize.ExtraLarge || isTablet }
    // The height is what is short, above a keyboard most of all.
    val widest = minOf(most.coerceAtLeast(LEAST_FACE) * (size.width / size.height), (size.width * 1.2f).dp)
    Column(
        Modifier.fillMaxWidth().padding(vertical = NessieSpace.s12),
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s12), horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        AdminHomeWidgetPreview(
            press, design, studio.content ?: design.sample, studio.picture, size,
            Modifier.padding(horizontal = NessieSpace.s16).widthIn(max = widest))
        NessiePageMargin {
            NessieSegmentedControl(
                session.adminText("homeWidgets.studio.size"), size, { size = it },
                sizes.map { NessieOption(it, session.adminText("homeWidgets.size." + it.key)) })
        }
    }
}

private const val TABLET = 600
private val LEAST_FACE = 110.dp

@Composable
private fun ColumnScope.StudioConversation(
    session: AdminSession, studio: HomeWidgetStudio, problem: String?, delete: () -> Unit,
) {
    val scroll = rememberScrollState()
    LaunchedEffect(studio.messages, studio.activity) {
        withFrameNanos { }
        if (studio.messages.isNotEmpty()) scroll.scrollTo(scroll.maxValue)
    }
    Column(
        Modifier.weight(1f).fillMaxWidth().verticalScroll(scroll).padding(vertical = NessieSpace.s8)
            .semantics { liveRegion = LiveRegionMode.Polite },
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s12),
    ) {
        if (studio.messages.isEmpty()) StudioOpening(session, studio)
        val person = session.viewer.displayName.ifEmpty { session.adminText("common.unknownUser") }
        val designer = session.adminText("homeWidgets.studio.designer")
        studio.messages.forEach { message ->
            val author = if (message.isMine) person else designer
            NessieMessageRow(author, "", avatar = {
                NessieAvatar(
                    author, icon = NessieIconName.Sparkles.takeIf { !message.isMine }, size = NessieAvatarSize.Sm)
            }) { TranscriptText(session.page, message.words) }
        }
        studio.activity?.let { NessieSpinner(label = session.adminText("homeWidgets.activity." + it.key)) }
        if (studio.isOutOfCredits) AdminAgentCredits(session)
        else if (studio.hasFailed) AdminPersonalProblem(session.adminText("homeWidgets.studio.failed"))
        AdminPersonalProblem(problem)
        if (studio.record != null && !studio.isWorking) {
            NessiePageMargin {
                NessieButton(
                    session.adminText("homeWidgets.studio.delete"), delete, icon = NessieIconName.Trash,
                    destructive = true)
            }
        }
    }
}

@Composable
private fun StudioOpening(session: AdminSession, studio: HomeWidgetStudio) {
    val isNew = studio.design == null
    AdminPersonalHint(session.adminText("homeWidgets.studio." + if (isNew) "introNew" else "introChange"))
    if (!isNew) return
    NessieSection(title = session.adminText("homeWidgets.studio.examples")) {
        for (example in listOf("morning", "sales", "focus")) {
            val words = session.adminText("homeWidgets.example.$example")
            NessieListRow(words, titleLines = 4) { studio.input = words }
        }
    }
}

@Composable
private fun StudioComposer(session: AdminSession, studio: HomeWidgetStudio) {
    val language = session.page.copy.locale.toLanguageTag()
    Column(Modifier.padding(bottom = NessieSpace.s8)) {
        NessiePageMargin {
            NessieComposer(
                studio.input, { studio.input = it },
                session.adminText("homeWidgets.studio." + if (studio.design == null) "describe" else "change"),
                onSend = { studio.send(language) }, isBusy = studio.isWorking)
            if (studio.isWorking) {
                NessieButton(
                    session.adminText("homeWidgets.studio.stop"), { studio.stop() }, icon = NessieIconName.Stop,
                    size = NessieButtonSize.Compact)
            }
        }
    }
}
