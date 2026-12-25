package works.nessie.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** The parts of an email, one under another with nothing between them: each brings its own space. */
@Composable
internal fun EmailStack(
    nodes: List<NessieEmailNode>,
    modifier: Modifier = Modifier,
    valign: NessieEmailValign = NessieEmailValign.Top,
) {
    val hugging = LocalEmailDrawing.current.hugging
    val arrangement = when (valign) {
        NessieEmailValign.Top -> Arrangement.Top
        NessieEmailValign.Middle -> Arrangement.Center
        NessieEmailValign.Bottom -> Arrangement.Bottom
    }
    Column(if (hugging) modifier else modifier.fillMaxWidth(), arrangement) {
        for (node in nodes) EmailNode(node, Modifier.align(node.align.horizontal))
    }
}

private val NessieEmailNode.align: NessieEmailAlign
    get() = when (this) {
        is NessieEmailNode.Text -> align
        is NessieEmailNode.Picture -> align
        is NessieEmailNode.Button -> align
        is NessieEmailNode.Rule -> align
        is NessieEmailNode.Box -> align
        is NessieEmailNode.Row -> align
        is NessieEmailNode.Space, is NessieEmailNode.Slot -> NessieEmailAlign.Left
    }

@Composable
private fun EmailNode(node: NessieEmailNode, modifier: Modifier) {
    when (node) {
        is NessieEmailNode.Text -> EmailWords(node, modifier)
        is NessieEmailNode.Picture -> EmailPicture(node, modifier)
        is NessieEmailNode.Button -> EmailButton(node, modifier)
        is NessieEmailNode.Rule ->
            Box(modifier.emailShare(node.share, node.length).height(node.thickness.dp)
                .background(emailColor(node.color)))
        is NessieEmailNode.Space -> Box(modifier.height(node.height.dp))
        is NessieEmailNode.Box -> EmailBox(node, modifier)
        is NessieEmailNode.Row -> EmailRow(node, modifier)
        is NessieEmailNode.Slot -> EmailSlot(node, modifier)
    }
}

private fun Modifier.edges(edges: NessieEmailEdges): Modifier =
    padding(edges.left.dp, edges.top.dp, edges.right.dp, edges.bottom.dp)

/** Draws what is inside with its own answer to whether it may spread. */
@Composable
private fun EmailInside(hugging: Boolean, content: @Composable () -> Unit) {
    val drawing = LocalEmailDrawing.current
    if (drawing.hugging == hugging) return content()
    CompositionLocalProvider(LocalEmailDrawing provides drawing.copy(hugging = hugging), content = content)
}

@Composable
private fun EmailBox(box: NessieEmailNode.Box, modifier: Modifier) {
    val drawing = LocalEmailDrawing.current
    val frame = box.frame
    val across = when {
        box.width != null -> Modifier.width(box.width.dp)
        box.hug -> Modifier
        else -> Modifier.fillMaxWidth()
    }
    // Square things in a rounded box are cut to its corners; a place for blocks keeps its handles outside.
    val cuts = frame.radius > 0 && frame.cutsCorners
    val cut = if (cuts) Modifier.clip(RoundedCornerShape(frame.radius.dp)) else Modifier
    EmailInside(box.hug) {
        EmailStack(
            frame.nodes,
            modifier.then(across).heightIn(min = frame.minHeight.dp).then(cut)
                .emailFace(frame, drawing.picture(frame)).edges(drawing.padding(frame)),
            frame.valign,
        )
    }
}

private val NessieEmailFrame.cutsCorners: Boolean
    get() = nodes.any { node ->
        when (node) {
            is NessieEmailNode.Row -> node.cells.none { it.frame.fill == null }
            is NessieEmailNode.Box -> node.frame.fill != null && !node.hug && node.width == null
            else -> false
        }
    }

@Composable
private fun EmailRow(row: NessieEmailNode.Row, modifier: Modifier) {
    val drawing = LocalEmailDrawing.current
    EmailRowLayout(row, drawing.phone, modifier) {
        for (cell in row.cells) {
            Box(Modifier.emailFace(cell.frame, drawing.picture(cell.frame)))
        }
        for (cell in row.cells) {
            Box(Modifier.edges(drawing.padding(cell.frame)), propagateMinConstraints = true) {
                EmailInside(cell.width == NessieEmailCellWidth.Hug) { EmailStack(cell.frame.nodes) }
            }
        }
    }
}

/** The size of the grey frame that waits for a picture, as the web's previews draw it. */
private const val EMPTY_RATIO = 536f / 220f
private const val LEAST_RATIO = 0.05f

@Composable
private fun EmailPicture(picture: NessieEmailNode.Picture, modifier: Modifier) {
    val image = LocalEmailDrawing.current.pictures[picture.source.orEmpty()]
    val own = image?.takeIf { it.height > 0 }?.let { it.width.toFloat() / it.height } ?: picture.ratio
    val sized = when {
        picture.square != null -> modifier.size(picture.square.dp)
        picture.height != null -> modifier.size((picture.height * (own ?: 1f)).dp, picture.height.dp)
        else -> modifier.emailShare(picture.share, most = picture.maxWidth)
            .aspectRatio(maxOf(LEAST_RATIO, own ?: EMPTY_RATIO))
    }
    val said = if (picture.alt.isEmpty()) {
        Modifier
    } else {
        Modifier.semantics {
            contentDescription = picture.alt
            role = Role.Image
        }
    }
    Box(sized.clip(RoundedCornerShape(picture.radius.dp)).then(said), Alignment.Center) { EmailImage(image) }
}

@Composable
private fun EmailImage(image: ImageBitmap?) {
    if (image != null) {
        Image(image, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
    } else {
        Box(Modifier.fillMaxSize().background(emailColor("#e5e7eb")), Alignment.Center) {
            NessieIcon(NessieIconName.Image, size = NessieIconSize.Lg, tint = emailColor("#9ca3af"))
        }
    }
}

@Composable
private fun EmailButton(button: NessieEmailNode.Button, modifier: Modifier) {
    val editing = LocalEmailEditing.current
    val block = LocalEmailBlock.current
    val shape = RoundedCornerShape(button.radius.dp)
    val outline = button.border?.let { Modifier.border(2.dp, emailColor(it), shape) } ?: Modifier
    val style = TextStyle(
        color = emailColor(button.color), fontSize = button.size.sp, fontWeight = FontWeight.Bold,
        fontFamily = LocalEmailDrawing.current.family(NessieEmailFace.Body), textAlign = TextAlign.Center,
    )
    Box(
        modifier.then(if (button.full) Modifier.fillMaxWidth() else Modifier)
            .background(emailColor(button.background), shape).then(outline)
            .padding(button.paddingX.dp, button.paddingY.dp),
        Alignment.Center,
    ) {
        if (button.edit != null && editing != null && editing.selection == block.id) {
            EmailField(button.label, button.edit, block, editing, style, hugging = true)
        } else {
            BasicText(button.label.ifEmpty { " " }, style = style)
        }
    }
}

/** Words, each paragraph with its own space, indent and mark. */
@Composable
private fun EmailWords(text: NessieEmailNode.Text, modifier: Modifier) {
    val drawing = LocalEmailDrawing.current
    val editing = LocalEmailEditing.current
    val block = LocalEmailBlock.current
    val size = if (drawing.phone) text.phoneSize ?: text.size else text.size
    val style = TextStyle(
        color = emailColor(text.color), fontSize = size.sp, fontWeight = FontWeight(text.weight),
        fontFamily = drawing.family(text.face), letterSpacing = text.letterSpacing.sp,
        lineHeight = (size * text.lineHeight).sp, textAlign = text.align.text,
        // A line of an email is as tall as its size times its line height, the letters in the middle of it.
        lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None),
    )
    if (text.edit != null && editing != null && editing.selection == block.id) {
        if (text.edit.rich && editing.richText != null) {
            Box(modifier.fillMaxWidth()) { EmailControls { editing.richText.invoke(block.id) } }
        } else {
            Box(modifier.fillMaxWidth()) {
                EmailField(text.paragraphs.joinToString("\n") { it.words }, text.edit, block, editing, style)
            }
        }
        return
    }
    Column(if (drawing.hugging) modifier else modifier.fillMaxWidth()) {
        for (paragraph in text.paragraphs) EmailParagraph(text, paragraph, size, style)
    }
}

@Composable
private fun EmailParagraph(
    text: NessieEmailNode.Text,
    paragraph: NessieEmailParagraph,
    size: Float,
    base: TextStyle,
) {
    val drawing = LocalEmailDrawing.current
    // Larger words in a line make it taller, as they do in the email.
    val largest = paragraph.runs.maxOfOrNull { it.size ?: size } ?: size
    val style = base.copy(
        lineHeight = (largest * text.lineHeight).sp, textAlign = (paragraph.align ?: text.align).text,
    )
    val quote = if (paragraph.quote) {
        Modifier.drawBehind { drawRect(emailColor("#d1d5db"), size = Size(3.dp.toPx(), this.size.height)) }
    } else {
        Modifier
    }
    val across = if (drawing.hugging) Modifier else Modifier.fillMaxWidth()
    Box(across.padding(top = paragraph.before.dp).then(quote)) {
        paragraph.marker?.let {
            BasicText(
                it, Modifier.width(maxOf(0f, paragraph.indent - 6).dp), style = base.copy(textAlign = TextAlign.Right),
                softWrap = false,
            )
        }
        BasicText(text.words(paragraph, size, drawing), across.padding(start = paragraph.indent.dp), style = style)
    }
}

private fun NessieEmailNode.Text.words(
    paragraph: NessieEmailParagraph,
    base: Float,
    drawing: EmailDrawing,
): AnnotatedString = buildAnnotatedString {
    for (run in paragraph.runs) {
        val lines = listOfNotNull(
            TextDecoration.Underline.takeIf { run.underline }, TextDecoration.LineThrough.takeIf { run.strike },
        )
        val style = SpanStyle(
            color = emailColor(run.color ?: color), fontSize = (run.size ?: base).sp,
            fontWeight = FontWeight(run.weight ?: weight), fontStyle = if (run.italic) FontStyle.Italic else null,
            fontFamily = drawing.family(run.face ?: face),
            textDecoration = if (lines.isEmpty()) null else TextDecoration.combine(lines),
        )
        withStyle(style) { append(if (uppercase) run.text.uppercase() else run.text) }
    }
    // A line nobody has written yet still has its height.
    if (length == 0) append(" ")
}
