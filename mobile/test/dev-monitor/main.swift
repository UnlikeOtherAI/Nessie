import Foundation

/// The computer monitor's history scale, against the production DevMonitorTrace. Compiled by run.mjs.
func sample(_ seconds: Double, _ cpu: Double?) -> DevMonitorSample {
  DevMonitorSample(taken: Date(timeIntervalSince1970: seconds), cpu: cpu, gpu: nil)
}

let trace = devMonitorTrace([sample(0, 10), sample(30, 20), sample(36, 30)])
precondition(trace.times.map(\.timeIntervalSince1970) == [0, 15, 30, 36], "a long silence is a gap")
precondition(trace.cpu == [10, nil, 20, 30], "the gap has no value")
precondition(trace.positions.map { ($0 * 100).rounded() } == [40, 65, 90, 100], "sixty seconds wide")
precondition(devMonitorTrace([sample(0, 1), sample(90, 2)]).positions.first == 0, "older readings sit at the start")
precondition(devMonitorTrace([]).times.isEmpty)
print("dev monitor history: ok")
