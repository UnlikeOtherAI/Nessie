import Foundation

// Where widgets may sit on the dashboard's grid. The same numbers as the web and the server.

/// A place in grid cells, counted from the top left.
struct DashboardCells: Equatable {
  let column: Int
  let row: Int
  let width: Int
  let height: Int
}

/// The smallest and largest a kind of widget may be, as `DASHBOARD_WIDGET_SIZES` says.
struct DashboardSizeLimit: Equatable {
  let minWidth: Int
  let minHeight: Int
  let maxWidth: Int
  let maxHeight: Int
}

func dashboardSizeLimit(_ kind: String) -> DashboardSizeLimit {
  switch kind {
  case "stat": return DashboardSizeLimit(minWidth: 3, minHeight: 3, maxWidth: 12, maxHeight: 8)
  case "status": return DashboardSizeLimit(minWidth: 3, minHeight: 2, maxWidth: 12, maxHeight: 6)
  case "timeseries", "bar": return DashboardSizeLimit(minWidth: 4, minHeight: 5, maxWidth: 12, maxHeight: 20)
  case "donut": return DashboardSizeLimit(minWidth: 4, minHeight: 5, maxWidth: 8, maxHeight: 16)
  case "gauge": return DashboardSizeLimit(minWidth: 3, minHeight: 4, maxWidth: 6, maxHeight: 12)
  case "scatter": return DashboardSizeLimit(minWidth: 4, minHeight: 5, maxWidth: 12, maxHeight: 20)
  case "table": return DashboardSizeLimit(minWidth: 4, minHeight: 5, maxWidth: 12, maxHeight: 30)
  default: return DashboardSizeLimit(minWidth: 1, minHeight: 1, maxWidth: 12, maxHeight: 40)
  }
}

/// Places for widgets a layout does not name yet, under what it has, as `completeDashboardLayout` does.
func dashboardNewPlaces(count: Int, below: Int, columns: Int, width: Int) -> [DashboardCells] {
  var top = below
  return (0..<max(count, 0)).map { index in
    let place = DashboardCells(column: (index * width) % columns, row: top, width: min(width, columns), height: 6)
    if (index + 1) * width >= columns { top += 6 }
    return place
  }
}
