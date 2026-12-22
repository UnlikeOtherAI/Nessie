import NessieUI
import SwiftUI

struct PayrollResolution {
  var match = ""
  var name = ""
  var member = ""
  var cells = [String: String]()

  func payload(_ index: Int) -> [String: Any] {
    var row: [String: Any] = ["row": index, "cells": cells]
    switch match {
    case "skip": row["skip"] = true
    case "create":
      row["create"] = true
      if !member.isEmpty { row["uoaSubject"] = member }
      if !name.isEmpty { row["payslipName"] = name }
    case "": break
    default: row["employee"] = match
    }
    return row
  }
}

struct PayrollColumns {
  let data: ChatValue
  var mapping: [String]
  var total: String
  var decisions = [Int: PayrollResolution]()
  var columns: [String] { data["columns"].items.map(\.text) }
  var rows: [ChatValue] { data["rows"].items }

  init(_ inspection: ChatValue, target: PayrollTarget) throws {
    data = inspection
    mapping = inspection["mapping"].items.map(\.text)
    total = inspection["total"] == .null ? "" : String(inspection["total"].count)
    guard (1...32).contains(columns.count), mapping.count == columns.count, rows.count <= 201,
      mapping.allSatisfy(target.fields.contains), data["people"].items.allSatisfy({ UUID(uuidString: $0.id) != nil })
    else { throw URLError(.cannotParseResponse) }
  }

  func choices(employer: String) -> [String: Any] {
    let rows = decisions.keys.sorted().compactMap { decisions[$0]?.payload($0) }
    var value: [String: Any] = ["mapping": mapping, "decisions": rows, "total": Int(total) as Any? ?? NSNull()]
    if !employer.isEmpty { value["employerId"] = employer }
    return value
  }

  func cell(_ index: Int, _ column: Int) -> String {
    guard rows.indices.contains(index - 2) else { return "" }
    let cells = rows[index - 2].items
    return cells.indices.contains(column) ? cells[column].text : ""
  }
}

struct PayrollMap: View {
  let target: PayrollTarget
  @Binding var input: PayrollColumns

  var body: some View {
    let key = target.hours ? "hoursMapping" : target.people ? "peopleMapping" : "runMapping"
    let options = target.fields.map { NessieOption($0, importCopy("f_" + $0)) }
    NessieNotice(importCopy(key, ["currency": input.data["currency"].text])).nessiePageMargin()
    ForEach(input.columns.indices, id: \.self) { column in
      let name = input.columns[column]
      NessieSection(name) {
        let sample = input.rows.prefix(3).indices.map { input.cell($0 + 2, column) }
        NessieValueRow(importCopy("column"), value: sample.joined(separator: " · "))
        let title = importCopy("field")
        NessieFormField(title, isRequired: true) {
          NessieSelect(title, selection: $input.mapping[column], options: options)
        }
        let field = input.mapping[column]
        if field != "ignore" && field == input.data["mapping"].items[column].text {
          NessieNotice(importCopy("guess"))
        }
      }
    }
    if !target.people && !target.hours {
      NessieSection {
        let title = importCopy("totalRow")
        let options = input.rows.indices.map { index in
          let row = String(index + 2)
          let sample = input.rows[index].items.prefix(2).map(\.text).joined(separator: " · ")
          return NessieOption(row, row + " · " + sample)
        }
        NessieFormField(title) {
          NessieSelect(title, selection: $input.total, options: [NessieOption("", importCopy("none"))] + options)
        }.disabled(input.data["total"] != .null)
      }
    }
  }
}

struct PayrollImportRows: View {
  let scope: PayrollScope
  let target: PayrollTarget
  let preview: ChatValue
  @Binding var input: PayrollColumns
  @State private var expanded: Int?

  var body: some View {
    ForEach(preview["totals"].items, id: \.self) { row in
      NessieNotice(importCopy("totalMismatch", ["column": row["column"].text, "actual": row["actual"].text,
                                                "expected": row["expected"].text])).nessiePageMargin()
    }
    ForEach(preview["rows"].items, id: \.self) { row in
      let index = row["row"].count
      let number = row["number"].text
      let label = importCopy("row", ["row": String(index)])
      let title = [number, label].filter { !$0.isEmpty }.joined(separator: " · ")
      NessieSection(title) {
        NessieNotice(importCopy("s_" + row["status"].text, [
          "number": number, "actual": row["actual"].text, "expected": row["expected"].text
        ]))
        NessieButton(importCopy(expanded == index ? "done" : "edit")) {
          expanded = expanded == index ? nil : index
        }
        if expanded == index { editor(index) }
      }
    }
  }

  @ViewBuilder private func editor(_ index: Int) -> some View {
    let row = Binding(get: { input.decisions[index] ?? PayrollResolution() }, set: { input.decisions[index] = $0 })
    let options = ["", "skip"] + (target.people ? ["create"] : [])
    let labels = ["byNumber", "skip", "newNumber"]
    let actions = options.indices.map { NessieOption(options[$0], importCopy(labels[$0])) }
    let people = input.data["people"].items.map { NessieOption($0.id, $0["number"].text) }
    let match = importCopy("match")
    NessieFormField(match) {
      NessieSelect(match, selection: Binding(get: { row.wrappedValue.match }, set: { value in
        row.wrappedValue = PayrollResolution(match: value, cells: row.wrappedValue.cells)
      }), options: actions + people)
    }
    if target.people && row.wrappedValue.match == "create" {
      if !input.mapping.contains("payslipName") {
        let title = importCopy("f_payslipName")
        NessieFormField(title, isRequired: true) { NessieTextField(title, text: row.name) }
      }
      PayrollMember(scope: scope, selection: row.member, picking: true)
    }
    ForEach(input.columns.indices, id: \.self) { column in
      if input.mapping[column] != "ignore" {
        let title = input.columns[column]
        let key = String(column)
        NessieFormField(title) {
          NessieTextField(title, text: Binding(get: { row.wrappedValue.cells[key] ?? input.cell(index, column) },
                                              set: { row.wrappedValue.cells[key] = $0 }))
        }
      }
    }
  }
}
