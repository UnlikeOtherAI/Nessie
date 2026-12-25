package works.nessie.ui.gallery

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import org.json.JSONObject
import works.nessie.ui.NessieEmailAction
import works.nessie.ui.NessieEmailBlock
import works.nessie.ui.NessieEmailCanvas
import works.nessie.ui.NessieEmailEditor
import works.nessie.ui.NessieEmailLabels
import works.nessie.ui.NessieEmailNode
import works.nessie.ui.NessieEmailPlace
import works.nessie.ui.NessieEmailRun
import works.nessie.ui.NessieEmailThumbnail
import works.nessie.ui.NessieEmailWidth
import works.nessie.ui.NessieSpace
import works.nessie.ui.nessieEmailPage

private val emailLabels = NessieEmailLabels("Add block", "Add above", "Add below", "Nothing in it yet") { it }

/** An email being written: tap a block, type over the heading, add after it, or hold a block and drag it. */
@Composable
internal fun EmailCanvasExample() {
    var page by remember { mutableStateOf(emailSample) }
    var selection by remember { mutableStateOf<String?>("title") }
    fun change(id: String, next: (NessieEmailBlock) -> NessieEmailBlock?) {
        page = page.copy(blocks = page.blocks.mapNotNull { if (it.id == id) next(it) else it })
    }
    NessieEmailCanvas(
        page,
        NessieEmailWidth.Phone,
        editor = NessieEmailEditor(
            selection, emailLabels,
            onSelect = { selection = it },
            onAdd = {},
            onMove = { id, place ->
                val from = page.blocks.indexOfFirst { it.id == id }
                if (place.slot == NessieEmailPlace.ROOT && from >= 0) {
                    val blocks = page.blocks.toMutableList()
                    val block = blocks.removeAt(from)
                    blocks.add(if (place.index > from) place.index - 1 else place.index, block)
                    page = page.copy(blocks = blocks)
                }
            },
            onType = { id, _, words ->
                change(id) { block -> block.copy(nodes = block.nodes.map { it.saying(words) }) }
            },
            actions = { id -> listOf(NessieEmailAction("Remove") { change(id) { null } }) },
        ),
    )
}

private fun NessieEmailNode.saying(words: String): NessieEmailNode = when (this) {
    is NessieEmailNode.Text -> copy(paragraphs = listOf(paragraphs.first().copy(runs = listOf(NessieEmailRun(words)))))
    is NessieEmailNode.Button -> copy(label = words)
    else -> this
}

/** Designs in a chooser, one of them still being read. */
@Composable
internal fun EmailThumbnailExample() {
    val size = DpSize(150.dp, 188.dp)
    Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
        NessieEmailThumbnail(emailSample, "sample", size, label = "The spring list")
        NessieEmailThumbnail(null, "reading", size, label = "Still being read")
    }
}

/** A made-up email, the same in all three galleries. */
private val emailSample by lazy { nessieEmailPage(JSONObject(EMAIL_JSON)) }

private const val EMAIL_JSON = """
{
  "background": "#eef2f1", "bodyFont": {"family": "Inter", "category": "sans-serif"},
  "headingFont": {"family": "Lora", "category": "serif"}, "cardColor": "#ffffff", "cardPadding": 32,
  "cardPaddingPhone": 20, "cardRadius": 12, "footerPaddingX": 16, "gap": 20, "marginX": 12, "marginY": 24,
  "phoneWidth": 360, "width": 600,
  "footer": {
    "kind": "text", "align": "center", "color": "#6b7280", "face": "body", "letterSpacing": 0,
    "lineHeight": 1.5, "size": 12, "uppercase": false, "weight": 400,
    "paragraphs": [
      {
        "before": 0, "indent": 0, "runs": [{"text": "Brightwater Studio, 14 Quay Street, Leith"}]
      },
      {
        "before": 0, "indent": 0, "runs": [{"text": "You get this because you joined the list. Unsubscribe"}]
      }
    ]
  },
  "blocks": [
    {
      "id": "eyebrow", "type": "Text", "wide": false,
      "nodes": [
        {
          "kind": "text", "align": "center", "color": "#0f766e", "face": "body", "letterSpacing": 1.5,
          "lineHeight": 1.5, "size": 12, "uppercase": true, "weight": 700,
          "paragraphs": [{"before": 0, "indent": 0, "runs": [{"text": "Brightwater Studio"}]}]
        }
      ]
    },
    {
      "id": "title", "type": "Heading", "wide": false,
      "nodes": [
        {
          "kind": "text", "align": "center", "color": "#1f2937", "face": "heading", "letterSpacing": 0,
          "lineHeight": 1.2, "size": 34, "uppercase": false, "weight": 700, "phoneSize": 28,
          "edit": {"field": "text", "limit": 300, "rich": false},
          "paragraphs": [{"before": 0, "indent": 0, "runs": [{"text": "The spring list is open"}]}]
        }
      ]
    },
    {
      "id": "picture", "type": "Image", "wide": false,
      "nodes": [
        {
          "kind": "picture", "align": "center", "alt": "The studio table", "height": null, "maxWidth": null,
          "radius": 8, "ratio": 2.4, "share": 1, "source": null, "square": null
        }
      ]
    },
    {
      "id": "body", "type": "Text", "wide": false,
      "nodes": [
        {
          "kind": "text", "align": "left", "color": "#1f2937", "face": "body", "letterSpacing": 0,
          "lineHeight": 1.5, "size": 16, "uppercase": false, "weight": 400,
          "paragraphs": [
            {
              "before": 0, "indent": 0,
              "runs": [
                {"text": "Eight prints, "}, {"text": "forty copies each", "weight": 700},
                {"text": ", on sale from Thursday at nine."}
              ]
            },
            {"before": 8, "indent": 24, "marker": "•", "runs": [{"text": "Signed by the printer"}]},
            {
              "before": 4, "indent": 24, "marker": "•",
              "runs": [{"text": "Posted flat, "}, {"text": "see how", "color": "#0f766e", "underline": true}]
            }
          ]
        }
      ]
    },
    {
      "id": "button", "type": "Button", "wide": false,
      "nodes": [
        {
          "kind": "button", "align": "center", "background": "#0f766e", "border": null, "color": "#ffffff",
          "edit": {"field": "label", "limit": 80, "rich": false}, "full": false, "label": "See the prints",
          "paddingX": 24, "paddingY": 12, "radius": 8, "size": 16
        }
      ]
    },
    {
      "id": "band", "type": "Section", "wide": true,
      "nodes": [
        {
          "kind": "box", "align": "left", "hug": false, "width": null,
          "frame": {
            "background": null, "border": null, "fill": "#e3eeec", "minHeight": 0,
            "padding": [28, 32, 28, 32], "radius": 0, "valign": "top", "phonePadding": [24, 20, 24, 20],
            "nodes": [
              {
                "kind": "slot", "id": "band:blocks", "refuses": ["Section"],
                "blocks": [
                  {
                    "id": "visit", "type": "Heading", "wide": false,
                    "nodes": [
                      {
                        "kind": "text", "align": "left", "color": "#1f2937", "face": "heading",
                        "letterSpacing": 0, "lineHeight": 1.3, "size": 22, "uppercase": false, "weight": 700,
                        "paragraphs": [{"before": 0, "indent": 0, "runs": [{"text": "Come and see them"}]}]
                      }
                    ]
                  },
                  {
                    "id": "cards", "type": "FeatureCards", "wide": false,
                    "nodes": [
                      {
                        "kind": "row", "align": "left", "flip": false, "gapShare": 0.04, "hug": false,
                        "phone": "stack", "stackGap": 12,
                        "cells": [
                          {
                            "width": "share", "size": 0.48,
                            "frame": {
                              "background": null, "border": {"color": "#d1d5db", "dashed": false, "width": 1},
                              "fill": "#ffffff", "minHeight": 0, "padding": [16, 16, 16, 16], "radius": 8,
                              "valign": "top",
                              "nodes": [
                                {
                                  "kind": "text", "align": "left", "color": "#1f2937", "face": "heading",
                                  "letterSpacing": 0, "lineHeight": 1.3, "size": 18, "uppercase": false,
                                  "weight": 700,
                                  "paragraphs": [{"before": 0, "indent": 0, "runs": [{"text": "Friday"}]}]
                                },
                                {"kind": "space", "height": 6},
                                {
                                  "kind": "text", "align": "left", "color": "#4b5563", "face": "body",
                                  "letterSpacing": 0, "lineHeight": 1.5, "size": 14, "uppercase": false,
                                  "weight": 400,
                                  "paragraphs": [
                                    {"before": 0, "indent": 0, "runs": [{"text": "Open late, until eight."}]}
                                  ]
                                }
                              ]
                            }
                          },
                          {
                            "width": "share", "size": 0.48,
                            "frame": {
                              "background": null, "border": {"color": "#d1d5db", "dashed": false, "width": 1},
                              "fill": "#ffffff", "minHeight": 0, "padding": [16, 16, 16, 16], "radius": 8,
                              "valign": "top",
                              "nodes": [
                                {
                                  "kind": "text", "align": "left", "color": "#1f2937", "face": "heading",
                                  "letterSpacing": 0, "lineHeight": 1.3, "size": 18, "uppercase": false,
                                  "weight": 700,
                                  "paragraphs": [{"before": 0, "indent": 0, "runs": [{"text": "Saturday"}]}]
                                },
                                {"kind": "space", "height": 6},
                                {
                                  "kind": "text", "align": "left", "color": "#4b5563", "face": "body",
                                  "letterSpacing": 0, "lineHeight": 1.5, "size": 14, "uppercase": false,
                                  "weight": 400,
                                  "paragraphs": [
                                    {
                                      "before": 0, "indent": 0,
                                      "runs": [{"text": "A printing hour for children at eleven."}]
                                    }
                                  ]
                                }
                              ]
                            }
                          }
                        ]
                      }
                    ]
                  }
                ]
              }
            ]
          }
        }
      ]
    },
    {
      "id": "rule", "type": "Divider", "wide": false,
      "nodes": [
        {
          "kind": "rule", "align": "center", "color": "#d1d5db", "length": null, "share": 0.4, "thickness": 1
        }
      ]
    }
  ]
}
"""
