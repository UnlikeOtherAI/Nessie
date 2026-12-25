package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class OfficePreviewTest {
    /** Every picture the renderer asked about, as text. */
    private val asked = mutableListOf<String>()

    private fun preview(kind: PreviewKind, vararg parts: Pair<String, String>) = officeFixture(asked, kind, *parts)

    @Test
    fun wordKeepsRunFormattingAndLocalPicturesButLoadsNoLinkedPicture() {
        val doc = preview(PreviewKind.Word,
            "word/document.xml" to """<w:document xmlns:w="word" xmlns:r="rel" xmlns:a="drawing">
                <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Review &amp; &lt;script&gt;</w:t></w:r></w:p>
                <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Proof</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
                <a:blip r:embed="local"/><a:blip r:embed="remote"/><a:blip r:embed="outside"/>
            </w:document>""",
            "word/media/test.png" to "picture", "word/media/linked.png" to "blocked",
            "word/_rels/document.xml.rels" to """<Relationships>
                <Relationship Id="local" Target="media/test.png"/>
                <Relationship Id="remote" TargetMode="External" Target="media/linked.png"/>
                <Relationship Id="outside" Target="../word/media/linked.png"/>
            </Relationships>""")
        val blocks = doc.blocks()
        assertEquals(
            listOf(OfficeRun("Review & <script>", bold = true)), (blocks[0] as OfficeBlock.Text).paragraph.runs,
        )
        val table = (blocks[1] as OfficeBlock.Grid).table
        assertEquals(OfficeTableKind.Document, table.kind)
        val cell = table.rows.single().also { assertNull(it.number) }.cells.single()
        assertEquals("Proof", cell.said())
        assertEquals(1, cell.span)
        assertFalse(cell.header)
        val picture = blocks[2] as OfficeBlock.Picture
        assertNull(picture.description)
        assertEquals(OfficeImage("picture".toByteArray(), "image/png", 8, 6), picture.image)
        assertEquals(listOf("picture"), asked)
    }

    @Test
    fun wordPreservesOnlyReferencedHeadersAndFootersInReadingOrder() {
        val doc = preview(PreviewKind.Word,
            "word/document.xml" to """<document><p><t>Body</t></p><sectPr>
                <headerReference id="top"/><footerReference id="bottom"/></sectPr></document>""",
            "word/header1.xml" to "<hdr><p><t>Private</t></p></hdr>",
            "word/header2.xml" to "<hdr><p><t>Unused</t></p></hdr>",
            "word/footer1.xml" to "<ftr><p><t>Contact</t></p></ftr>",
            "word/_rels/document.xml.rels" to """<Relationships>
                <Relationship Id="top" Target="header1.xml"/>
                <Relationship Id="bottom" Target="footer1.xml"/></Relationships>""")
        assertEquals(listOf("Private", "Body", "Contact"), doc.sections.map { it.said() })
        assertTrue(doc.sections.all { it.title == null })
    }

    @Test
    fun workbookUsesCellStylesAndWorkbookDateEpoch() {
        fun render(epoch: Boolean): List<String> = (preview(PreviewKind.Workbook,
            "xl/workbook.xml" to """<workbook><workbookPr date1904="$epoch"/></workbook>""",
            "xl/styles.xml" to """<styleSheet><numFmts>
                <numFmt numFmtId="166" formatCode="[${'$'}USD-409]#,##0.00"/></numFmts>
                <cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="166"/></cellXfs></styleSheet>""",
            "xl/worksheets/sheet1.xml" to """<worksheet><sheetData><row r="1">
                <c r="A1" s="1"><v>61</v></c><c r="B1" s="2"><v>12.5</v></c>
            </row></sheetData></worksheet>""").blocks().single() as OfficeBlock.Grid).table.let { table ->
            assertEquals(OfficeTableKind.Sheet, table.kind)
            val row = table.rows.single()
            assertEquals("1", row.number)
            assertTrue(row.cells.all { !it.header && it.span == 1 })
            row.cells.map { it.said() }
        }
        assertEquals(listOf(officeDate(1900, 3, 1), officeDollars(12.5)), render(false))
        assertEquals(listOf(officeDate(1904, 3, 2), officeDollars(12.5)), render(true))
    }

    @Test
    fun sheetKeepsBlankColumnsSharedStringsAndCachedValuesOnly() {
        val doc = preview(PreviewKind.Workbook,
            "xl/sharedStrings.xml" to "<sst><si><t>Studio</t></si></sst>",
            "xl/worksheets/sheet1.xml" to """<worksheet><sheetData><row r="1">
                <c t="s" r="A1"><v>0</v></c><c r="C1"><f>2+3</f><v>5</v></c>
            </row></sheetData></worksheet>""")
        val row = (doc.blocks().single() as OfficeBlock.Grid).table.rows.single()
        assertEquals("1", row.number)
        assertEquals(listOf("Studio", "", "5"), row.cells.map { it.said() })
        assertEquals(listOf(1, 1, 1), row.cells.map { it.span })
    }

    @Test
    fun chartOnlySlideUsesCachedSeriesAndProvidesTheSameReadableValues() {
        val doc = preview(PreviewKind.Slides,
            "ppt/slides/slide1.xml" to """<sld><cSld><spTree><graphicFrame>
                <chart id="local"/></graphicFrame></spTree></cSld></sld>""",
            "ppt/slides/_rels/slide1.xml.rels" to """<Relationships>
                <Relationship Id="local" Target="../charts/chart1.xml"/></Relationships>""",
            "ppt/charts/chart1.xml" to """<chartSpace><chart><title><t>Proofs</t></title>
                <plotArea><barChart><ser><tx><v>Sent</v></tx>
                <cat><strLit><pt idx="0"><v>May</v></pt></strLit></cat>
                <val><numRef><numCache><pt idx="0"><v>17</v></pt></numCache></numRef></val>
                </ser></barChart></plotArea></chart></chartSpace>""")
        val chart = doc.charts.single()
        assertEquals("Proofs", chart.title)
        assertEquals(listOf("Sent"), chart.series.map { it.label })
        assertEquals("May", chart.categories.single())
        assertEquals(listOf(17.0), chart.series.single().values)
        val shape = doc.slide().items().single()
        assertNull(shape.frame)
        assertEquals(listOf(OfficeRun("Proofs", bold = true)), (shape.blocks[0] as OfficeBlock.Text).paragraph.runs)
        val table = (shape.blocks[1] as OfficeBlock.Grid).table
        assertEquals(OfficeTableKind.Chart, table.kind)
        assertEquals(listOf("", "Sent"), table.rows[0].cells.map { it.said() })
        assertEquals(listOf("May", "17"), table.rows[1].cells.map { it.said() })
        assertEquals(listOf(true, true), table.rows[0].cells.map { it.header })
        assertEquals(listOf(true, false), table.rows[1].cells.map { it.header })
    }

    @Test
    fun slidesKeepInheritedContentInLayerOrderWithPartScopedRelationships() {
        val doc = officeDeck(asked)
        assertEquals(1, doc.sections.size)
        val slide = doc.slide()
        assertEquals(1000L, slide.width)
        assertEquals(1000L, slide.height)
        val said = slide.said()
        assertTrue(said.indexOf("Master legend") in 0 until said.indexOf("Layout legend"))
        assertTrue(said.indexOf("Layout legend") in 0 until said.indexOf("Slide body"))
        assertTrue(said.contains("Master footer"))
        assertTrue(said.contains("Slide footer"))
        assertTrue(said.contains("[picture]"))
        assertEquals(listOf("picture"), asked)
        for (prompt in listOf("Master body prompt", "Layout body prompt", "Layout footer", "Hidden classification")) {
            assertFalse(said.contains(prompt))
        }
        assertEquals(OfficeBackdrop.Clear, slide.backdrop)
        // The layout's placeholder says where the slide's shape is. The slide's shape says what, and has no fill.
        val body = slide.items().single { it.blocks.said() == "Slide body" }
        assertOfficeFrame(body, 0.1, 0.1, 0.2, 0.1)
        assertNull(body.coat)
        assertOfficeFrame(slide.painted(), 0.1, 0.1, 0.2, 0.1)
        assertEquals(OfficeFill.Solid("FFAA00"), slide.painted().coat?.fill)
        assertEquals(officeBoxOutline, slide.painted().coat?.outline)
    }

    @Test
    fun slidesHonorMasterVisibilityAndFieldFlags() {
        for (slide in listOf(
            officeDeck(asked, slideFlags = "showMasterSp=\"0\"").slide(),
            officeDeck(asked, slideFlags = "showMasterSp=\"false\"").slide(),
            officeDeck(asked, layoutFlags = "showMasterSp=\"false\"").slide(),
        )) {
            assertFalse(slide.said().contains("Master legend"))
            assertFalse(slide.said().contains("Master footer"))
            assertTrue(slide.said().contains("Layout legend"))
            assertTrue(slide.said().contains("Slide body"))
        }
        val fields = officeDeck(asked, layoutFields = """<hf hdr="0"/>""").slide().said()
        assertFalse(fields.contains("Master footer"))
        assertTrue(fields.contains("Slide footer"))
    }

    @Test
    fun slideBackgroundInheritsOnlyUntilTheNearestOverride() {
        val solid = """<bg><bgPr><solidFill><srgbClr val="113355"/></solidFill></bgPr></bg>"""
        val picture = """<bg><bgPr><blipFill><blip embed="logo"/></blipFill></bgPr></bg>"""
        val clear = "<bg><bgPr><noFill/></bgPr></bg>"
        val own = officeDeck(asked, masterBg = solid).slide()
        assertEquals(OfficeBackdrop.Coat(OfficeCoat(OfficeFill.Solid("113355"), officeBoxOutline)), own.backdrop)
        assertEquals("FFFFFF", own.ink)
        val nearer = officeDeck(asked, masterBg = solid, layoutBg = picture).slide()
        assertEquals("picture", (nearer.backdrop as OfficeBackdrop.Picture).image.bytes.decodeToString())
        assertEquals("000000", nearer.ink)
        assertEquals(OfficeBackdrop.Clear, officeDeck(asked, masterBg = solid, slideBg = clear).slide().backdrop)
        assertEquals(OfficeBackdrop.Clear, officeDeck(asked, slideBg = picture).slide().backdrop)
        val unreadable = officeDeck(asked, slideBg = solid.replace("113355", "a;bad!")).slide()
        assertEquals(OfficeBackdrop.Clear, unreadable.backdrop)
    }

    @Test
    fun inheritedGradientKeepsConsecutiveStopsAtTheSamePosition() {
        val fill = """<bg><bgPr><gradFill><gsLst>
            <gs pos="0"><srgbClr val="111111"/></gs>
            <gs pos="10000"><srgbClr val="112233"/></gs>
            <gs pos="10%"><srgbClr val="445566"/></gs>
            <gs pos="100000"><srgbClr val="FFFFFF"/></gs>
        </gsLst></gradFill></bgPr></bg>"""
        val stops = listOf("111111", "112233", "445566", "FFFFFF").zip(listOf(0.0, 10.0, 10.0, 100.0)) { rgb, at ->
            OfficeStop(rgb, at)
        }
        assertEquals(OfficeFill.Linear(stops, 90.0), officeDeck(asked, masterBg = fill).slide().ground())
    }

    @Test
    fun radialBackgroundAndShapeKeepTheirOwnGeometryAndStops() {
        val colors = """<gsLst><gs pos="0"><srgbClr val="101010"/></gs>
            <gs pos="100000"><srgbClr val="FFAAEE"/></gs></gsLst>"""
        val focus = """<path path="circle"><fillToRect l="25000" t="75%" r="75000" b="25%"/></path>"""
        val stops = listOf(OfficeStop("101010", 0.0), OfficeStop("FFAAEE", 100.0))
        val slide = officeDeck(asked, masterBg = "<bg><bgPr><gradFill>$colors$focus</gradFill></bgPr></bg>",
            shapeFill = "<gradFill>$colors<lin ang=\"5400000\"/></gradFill>").slide()
        assertEquals(OfficeFill.Radial(stops, 25.0, 75.0), slide.ground())
        assertEquals(OfficeFill.Linear(stops, 180.0), slide.painted().coat?.fill)
    }

    @Test
    fun arrowsRoundedAndCustomGeometryKeepTheirFillBehindTheText() {
        val arrow = officeDeck(asked, geometry = """<prstGeom prst="rightArrow"/>""").slide().painted()
        assertEquals(officeArrowStart, arrow.coat?.outline?.segments?.take(4))
        assertEquals(OfficeFill.Solid("FFAA00"), arrow.coat?.fill)
        val rounded = officeDeck(asked, geometry = """<prstGeom prst="roundRect"/>""").slide().painted()
        val corner = OfficeSegment.Bend(100.0, 0.0, 100.0, 16.0)
        assertTrue(rounded.coat?.outline?.segments?.contains(corner) == true)
        val custom = """<custGeom><pathLst><path w="200" h="20">
            <moveTo><pt x="10" y="0"/></moveTo><lnTo><pt x="200" y="20"/></lnTo>
            <lnTo><pt x="0" y="20"/></lnTo><close/></path></pathLst></custGeom>"""
        val read = listOf(
            OfficeSegment.Move(5.0, 0.0), OfficeSegment.Line(100.0, 100.0), OfficeSegment.Line(0.0, 100.0),
            OfficeSegment.Close,
        )
        assertEquals(read, officeDeck(asked, geometry = custom).slide().painted().coat?.outline?.segments)
        // Geometry that cannot be read has no fill. The shape and the text around it are still there.
        val invalid = officeDeck(asked, geometry = custom.replace("x=\"10\"", "x=\"bad-path\"")).slide()
        assertTrue(invalid.items().none { it.coat != null })
        assertOfficeFrame(invalid.items().single { it.frame != null && it.blocks.isEmpty() }, 0.1, 0.1, 0.2, 0.1)
        assertTrue(invalid.said().contains("Master legend"))
    }

    @Test
    fun groupedShapesUseTheirLocalFrameAndSkipHiddenChildren() {
        val diagram = """<grpSp>
            <grpSpPr><xfrm rot="5400000" flipH="1"><off x="50" y="50"/><ext cx="400" cy="200"/>
            <chOff x="300" y="500"/><chExt cx="800" cy="400"/></xfrm></grpSpPr>
            <sp><spPr><xfrm><off x="500" y="700"/><ext cx="400" cy="200"/></xfrm>
            <prstGeom prst="rightArrow"/><solidFill><srgbClr val="21ACFF"/></solidFill></spPr></sp>
            <sp><spPr><xfrm><off x="300" y="500"/><ext cx="200" cy="100"/></xfrm>
            <prstGeom prst="diamond"/><solidFill><srgbClr val="F29810"/></solidFill></spPr></sp>
            <sp><nvSpPr><cNvPr hidden="1"/></nvSpPr><txBody><p><r><t>Secret child</t></r></p></txBody></sp>
            </grpSp>"""
        val slide = officeDeck(asked, diagram = diagram).slide()
        val group = slide.shapes.filterIsInstance<OfficeShape.Group>().single()
        assertOfficeFrame(group, 0.05, 0.05, 0.4, 0.2)
        assertEquals(OfficeTurn(degrees = 90.0, flipHorizontal = true), group.turn)
        val children = group.children.map { it as OfficeShape.Item }
        assertOfficeFrame(children[0], 0.25, 0.5, 0.5, 0.5)
        assertOfficeFrame(children[1], 0.0, 0.0, 0.25, 0.25)
        assertEquals(OfficeFill.Solid("21ACFF"), children[0].coat?.fill)
        assertEquals(OfficeFill.Solid("F29810"), children[1].coat?.fill)
        assertEquals(officeArrowStart, children[0].coat?.outline?.segments?.take(4))
        assertEquals(officeDiamond, children[1].coat?.outline?.segments)
        assertFalse(slide.said().contains("Secret child"))
    }

    @Test
    fun customArcsSupportDimensionsAndCalculatedGuides() {
        val geometry = """<custGeom><gdLst><gd name="radius" fmla="*/ w 1 2"/></gdLst><pathLst><path>
            <moveTo><pt x="r" y="vc"/></moveTo><arcTo wR="radius" hR="hd2" stAng="0" swAng="cd2"/>
            <lnTo><pt x="hc" y="t"/></lnTo><close/></path></pathLst></custGeom>"""
        // The arc is half a turn, from the right of the circle to its left, clockwise under it.
        val parts = officeDeck(asked, geometry = geometry).slide().painted().coat?.outline?.segments.orEmpty()
        assertEquals(OfficeSegment.Move(100.0, 50.0), parts[0])
        val arc = parts[1] as OfficeSegment.Arc
        assertOfficeNear(50.0, arc.radiusX)
        assertOfficeNear(50.0, arc.radiusY)
        assertOfficeNear(0.0, arc.x)
        assertOfficeNear(50.0, arc.y)
        assertTrue(arc.clockwise)
        assertEquals(listOf(OfficeSegment.Line(50.0, 0.0), OfficeSegment.Close), parts.drop(2))
        assertEquals(4, parts.size)
    }

    @Test
    fun rectangularAndShapeGradientsFollowTheirBoundariesAndInsets() {
        val fill = """<gradFill><gsLst><gs pos="0"><srgbClr val="000000"/></gs>
            <gs pos="100000"><srgbClr val="FFFFFF"/></gs></gsLst>
            <path path="shape"><fillToRect l="10%" t="25%" r="30%" b="25%"/></path></gradFill>"""
        val slide = officeDeck(asked, geometry = """<prstGeom prst="diamond"/>""", shapeFill = fill,
            masterBg = "<bg><bgPr>" + fill.replace("shape", "rect") + "</bgPr></bg>").slide()
        val stops = listOf(OfficeStop("000000", 0.0), OfficeStop("FFFFFF", 100.0))
        assertEquals(officeBoxOutline, (slide.backdrop as OfficeBackdrop.Coat).coat.outline)
        assertEquals(OfficeFill.Contours(false, 10.0, 25.0, 30.0, 25.0, stops), slide.ground())
        val coat = slide.painted().coat ?: error("the shape has no fill")
        assertEquals(officeDiamond, coat.outline.segments)
        assertEquals(OfficeFill.Contours(true, 10.0, 25.0, 30.0, 25.0, stops), coat.fill)
        val layers = officeLayers(coat.fill as OfficeFill.Contours)
        assertEquals(OfficeLayer("FFFFFF", 0.0, 0.0, 1.0, 1.0), layers.first())
        assertEquals(OfficeLayer("000000", 10.0, 25.0, 0.6, 0.5), layers.last())
        assertEquals(65, layers.size)
    }

    @Test
    fun aDocumentThatShowsNothingIsNotRead() {
        val unreadable = IllegalArgumentException::class.java
        assertThrows(unreadable) {
            preview(PreviewKind.Word, "word/document.xml" to "<document><p><t> </t></p><p/></document>")
        }
        assertThrows(unreadable) {
            preview(PreviewKind.Workbook, "xl/worksheets/sheet1.xml" to "<worksheet><sheetData/></worksheet>")
        }
        assertThrows(unreadable) {
            preview(PreviewKind.Slides, "ppt/slides/slide1.xml" to
                """<sld><cSld><spTree><sp><txBody><p><r><t> </t></r></p></txBody></sp></spTree></cSld></sld>""")
        }
    }

    @Test
    fun textThatLooksLikeMarkupStaysText() {
        val described = """<nvPicPr><cNvPr name="icon.png" descr="&lt;b&gt;Picture&lt;/b&gt; &amp; more"/></nvPicPr>"""
        val word = preview(PreviewKind.Word,
            "word/document.xml" to """<document>
                <p><r><t>&lt;script&gt;alert("x")&lt;/script&gt;</t></r></p>
                <tbl><tr><tc><p><r><t>&lt;img src=x onerror=alert(1)&gt;</t></r></p></tc></tr></tbl>
                <p><r><drawing><inline><pic>$described
                    <blipFill><blip embed="local"/></blipFill></pic></inline></drawing></r></p>
                </document>""",
            "word/media/icon.png" to "picture",
            "word/_rels/document.xml.rels" to
                """<Relationships><Relationship Id="local" Target="media/icon.png"/></Relationships>""")
        assertEquals("""<script>alert("x")</script> <img src=x onerror=alert(1)> [picture]""", word.said())
        assertEquals("<b>Picture</b> & more", (word.blocks().last() as OfficeBlock.Picture).description)
        val sheet = preview(PreviewKind.Workbook,
            "xl/sharedStrings.xml" to "<sst><si><t>&lt;b&gt;Shared&lt;/b&gt;</t></si></sst>",
            "xl/workbook.xml" to """<workbook xmlns:r="rel"><sheets>
                <sheet name="&lt;i&gt;Sheet&lt;/i&gt;" sheetId="1" r:id="rId1"/></sheets></workbook>""",
            "xl/_rels/workbook.xml.rels" to
                """<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>""",
            "xl/worksheets/sheet1.xml" to """<worksheet><sheetData><row r="1">
                <c t="s" r="A1"><v>0</v></c>
                <c t="inlineStr" r="B1"><is><t>&lt;script&gt;cell&lt;/script&gt;</t></is></c>
            </row></sheetData></worksheet>""")
        assertEquals("<i>Sheet</i>: <b>Shared</b> | <script>cell</script>", sheet.said())
        val deck = preview(PreviewKind.Slides,
            "ppt/slides/slide1.xml" to """<sld><cSld><spTree>
                <sp><nvSpPr><cNvPr name="Box" descr="&lt;svg onload=alert(1)&gt;"/></nvSpPr>
                    <txBody><p><r><t>&lt;script&gt;slide&lt;/script&gt;</t></r></p></txBody></sp>
                <pic>$described<blipFill><blip embed="logo"/></blipFill></pic>
                </spTree></cSld></sld>""",
            "ppt/slides/_rels/slide1.xml.rels" to """<Relationships>
                <Relationship Id="logo" Target="../media/logo.png"/></Relationships>""",
            "ppt/media/logo.png" to "picture")
        assertEquals("<script>slide</script>\n[picture]", deck.slide().said())
        val shot = deck.slide().items().last().blocks.single() as OfficeBlock.Picture
        assertEquals("<b>Picture</b> & more", shot.description)
    }

    @Test
    fun aRunKeepsOnlyAStyleThatCanBeRead() {
        val doc = preview(PreviewKind.Word, "word/document.xml" to """<document>
            <p><r><rPr><b val="0"/><i val="single"/><u val="none"/><strike/>
                <color val="a;bad!"/><sz val="8"/></rPr><t>One</t></r></p>
            <p><pPr><jc val="center"/></pPr><r><rPr><color val="C0FFEE"/><sz val="200"/></rPr>
                <t>Three</t><br/><t>four</t></r></p>
            <p><pPr><pStyle val="Heading2"/><numPr/></pPr><r><t>Five</t></r></p>
            <p><pPr><pStyle val="Title"/><buChar val="–"/></pPr>
                <r><rPr><sz val="17"/><u val="wavy"/></rPr><t>S</t><tab/><t>ix</t></r></p>
            <p><pPr><jc val="just"/></pPr><r><rPr><b/><sz/></rPr><t>Seven</t></r></p>
        </document>""")
        val lines = doc.blocks().map { (it as OfficeBlock.Text).paragraph }
        assertEquals(listOf(OfficeRun("One", italic = true, strike = true, size = 8)), lines[0].runs)
        val centred = OfficeParagraph(emptyList(), alignment = OfficeAlignment.Center)
        assertEquals(centred, lines[1].copy(runs = emptyList()))
        assertEquals("Three\nfour", lines[1].runs.joinToString("") { it.text })
        assertTrue(lines[1].runs.all { it.colour == "C0FFEE" && it.size == 72 && !it.bold && !it.underline })
        assertEquals(OfficeParagraph(listOf(OfficeRun("Five")), heading = 2, bullet = true), lines[2])
        val wavy = listOf(OfficeRun("S", underline = true, size = 8), OfficeRun("\t", underline = true, size = 8),
            OfficeRun("ix", underline = true, size = 8))
        assertEquals(OfficeParagraph(wavy, heading = 1, bullet = true), lines[3])
        assertEquals(OfficeParagraph(listOf(OfficeRun("Seven", bold = true)), alignment = OfficeAlignment.Justify),
            lines[4])
    }

    @Test
    fun aDocumentWithMoreThanAPreviewHoldsIsNotRead() {
        val relationship = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
        val path = "word/document.xml"
        fun word(count: Int) =
            preview(PreviewKind.Word, path to "<document><p><t>" + "x".repeat(count) + "</t></p></document>")
        assertEquals(OFFICE_TEXT_LIMIT, word(OFFICE_TEXT_LIMIT).said().length)
        assertThrows(IllegalArgumentException::class.java) { word(OFFICE_TEXT_LIMIT + 1) }
        // A deck draws the shapes of its layout on every slide, and each is counted where it is drawn.
        fun deck(shapes: Int): OfficePreview {
            val layout = "ppt/slideLayouts/slideLayout1.xml" to
                "<sldLayout><cSld><spTree>${"<sp/>".repeat(shapes)}</spTree></cSld></sldLayout>"
            val slides = (1..128).flatMap { number ->
                listOf(
                    "ppt/slides/slide$number.xml" to
                        """<sld><cSld><spTree><sp><txBody><p><r><t>x</t></r></p></txBody></sp></spTree></cSld></sld>""",
                    "ppt/slides/_rels/slide$number.xml.rels" to """<Relationships><Relationship Id="layout"
                        Type="$relationship/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>""",
                )
            }
            return preview(PreviewKind.Slides, layout, *slides.toTypedArray())
        }
        assertEquals(128, deck(540).sections.size)
        assertThrows(IllegalArgumentException::class.java) { deck(550) }
        val budget = OfficeBudget()
        budget.thing(OFFICE_BLOCK_LIMIT)
        assertThrows(IllegalArgumentException::class.java) { budget.thing() }
    }

    @Test
    fun picturesShareThePixelsTheyMayDecodeTo() {
        val room = OfficePictureRoom()
        assertTrue(room.admit(2000, 2000, "image/png"))
        assertTrue(room.admit(1000, 4000, "image/jpeg"))
        assertFalse(room.admit(1, 1, "image/png"))
        assertFalse(OfficePictureRoom().admit(3000, 3000, "image/png"))
        assertFalse(OfficePictureRoom().admit(10, 10, "image/gif"))
        assertFalse(OfficePictureRoom().admit(0, 10, "image/png"))
        assertEquals(1, officePictureSample(1000, 1000))
        assertEquals(1, officePictureSample(2048, 2048))
        assertEquals(2, officePictureSample(2049, 1000))
        assertEquals(2, officePictureSample(4000, 3000))
        assertEquals(2, officePictureSample(4096, 4096))
        assertEquals(4, officePictureSample(4100, 4100))
    }

    @Test
    fun aColourOfTheFileIsMadeReadableWhereItIsDrawn() {
        for (surface in listOf("FFFFFF", "0B1120", "F3F6FB")) {
            for (colour in listOf("000000", "FFFFFF", "FF0000", "FFFF00", "113355", "808080", "E5E7EB")) {
                assertTrue("$colour on $surface", officeContrast(officeReadable(colour, surface), surface) >= 4.5)
            }
        }
        assertEquals("000000", officeReadable("000000", "FFFFFF"))
        assertEquals("113355", officeReadable("113355", "FFFFFF"))
        assertEquals("FFFFFF", officeReadable("FFFFFF", "0B1120"))
        // Lightened towards white on a dark surface, darkened towards black on a light one. The hue stays.
        assertEquals("808080", officeReadable("000000", "0B1120"))
        assertEquals("707000", officeReadable("FFFF00", "FFFFFF"))
    }

    @Test
    fun anArcIsPlacedOnTheEllipseItIsDrawnOn() {
        val quarter = officeArc(100.0, 50.0, OfficeSegment.Arc(50.0, 25.0, 50.0, 75.0, clockwise = true))!!
        assertOfficeNear(50.0, quarter.centerX)
        assertOfficeNear(50.0, quarter.centerY)
        assertOfficeNear(0.0, quarter.start)
        assertOfficeNear(90.0, quarter.sweep)
        val half = officeArc(0.0, 50.0, OfficeSegment.Arc(50.0, 50.0, 100.0, 50.0, clockwise = false))!!
        assertOfficeNear(50.0, half.centerX)
        assertOfficeNear(50.0, half.centerY)
        assertOfficeNear(-180.0, half.sweep)
        assertNull(officeArc(50.0, 50.0, OfficeSegment.Arc(50.0, 50.0, 50.0, 50.0, clockwise = true)))
        assertNull(officeArc(50.0, 0.0, OfficeSegment.Arc(0.0, 50.0, 100.0, 50.0, clockwise = true)))
    }

    @Test
    fun aCellMayCoverTheColumnsAfterItAndALongOutlineHasNoFill() {
        val table = (preview(PreviewKind.Word, "word/document.xml" to """<document><tbl><tr>
            <tc><tcPr><gridSpan val="2"/></tcPr><p><r><t>Wide</t></r></p></tc><tc><p><r><t>Last</t></r></p></tc>
            </tr><tr><tc><tcPr><gridSpan val="0"/></tcPr><p><r><t>One</t></r></p></tc></tr></tbl></document>""")
            .blocks().single() as OfficeBlock.Grid).table
        assertEquals(listOf(2, 1), table.rows[0].cells.map { it.span })
        assertEquals(1, table.rows[1].cells.single().span)
        assertEquals("Wide", table.rows[0].cells.first().said())
        val line = """<lnTo><pt x="1" y="1"/></lnTo>"""
        val long = """<custGeom><pathLst><path><moveTo><pt x="0" y="0"/></moveTo>""" +
            line.repeat(OFFICE_OUTLINE_PARTS + 1) + "<close/></path></pathLst></custGeom>"
        for (geometry in listOf(long, """<prstGeom prst="line"/>""")) {
            val slide = officeDeck(asked, geometry = geometry).slide()
            assertTrue(slide.items().none { it.coat != null })
            assertTrue(slide.said().contains("Slide body"))
        }
    }

    @Test
    fun rejectsDocumentTypeDeclarationsAndOverBudgetPartsBeforeParsing() {
        val path = "word/document.xml"
        assertThrows(IllegalArgumentException::class.java) {
            preview(PreviewKind.Word, path to """<!DOCTYPE t [<!ENTITY title "Proof">]><t>&title;</t>""")
        }
        assertThrows(IllegalArgumentException::class.java) {
            preview(PreviewKind.Word, path to "<t>" + "x".repeat(4_000_000) + "</t>")
        }
    }
}
