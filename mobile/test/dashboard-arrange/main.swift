/// Where new widgets go and how big each kind may be, against the production DashboardPlaces.
precondition(
  dashboardNewPlaces(count: 3, below: 4, columns: 12, width: 6) == [
    DashboardCells(column: 0, row: 4, width: 6, height: 6), DashboardCells(column: 6, row: 4, width: 6, height: 6),
    DashboardCells(column: 0, row: 10, width: 6, height: 6)
  ], "two to a row of twelve")
precondition(dashboardNewPlaces(count: 2, below: 0, columns: 4, width: 4).map(\.row) == [0, 6], "one under another")
precondition(dashboardNewPlaces(count: 0, below: 9, columns: 8, width: 4).isEmpty)
precondition(dashboardSizeLimit("donut") == DashboardSizeLimit(minWidth: 4, minHeight: 5, maxWidth: 8, maxHeight: 16))
precondition(dashboardSizeLimit("status").maxHeight == 6)
print("dashboard places: ok")
