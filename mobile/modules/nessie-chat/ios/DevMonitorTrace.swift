import Foundation

/// One reading of a computer's history.
struct DevMonitorSample {
  let taken: Date
  let cpu: Double?
  let gpu: Double?
}

/// The last minute of readings on a shared time scale: where each sits across the chart, and its values.
struct DevMonitorTrace {
  var times: [Date] = []
  var positions: [Double] = []
  var cpu: [Double?] = []
  var gpu: [Double?] = []
}

/// Readings more than seven seconds apart are not joined, as on the web: an empty place goes between them.
func devMonitorTrace(_ samples: [DevMonitorSample]) -> DevMonitorTrace {
  var trace = DevMonitorTrace()
  guard let end = samples.last?.taken else { return trace }
  func add(_ time: Date, _ cpu: Double?, _ gpu: Double?) {
    trace.times.append(time)
    trace.positions.append(max(0, 1 + time.timeIntervalSince(end) / 60))
    trace.cpu.append(cpu)
    trace.gpu.append(gpu)
  }
  var previous: Date?
  for sample in samples {
    if let previous, sample.taken.timeIntervalSince(previous) > 7 {
      add(previous.addingTimeInterval(sample.taken.timeIntervalSince(previous) / 2), nil, nil)
    }
    add(sample.taken, sample.cpu, sample.gpu)
    previous = sample.taken
  }
  return trace
}
