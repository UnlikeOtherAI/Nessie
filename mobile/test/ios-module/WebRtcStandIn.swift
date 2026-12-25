import AVFoundation
import Foundation

// The part of the WebRTC-SDK pod (144.7559.15) the call client uses, as Swift sees its headers, so that the
// client type-checks without the pod. Update it together with the version in NessieVoiceCall.podspec.

public enum RTCLoggingSeverity { case verbose, info, warning, error, none }
public func RTCSetMinDebugLogLevel(_ severity: RTCLoggingSeverity) {}
@discardableResult public func RTCInitializeSSL() -> Bool { true }

public enum RTCSignalingState { case stable, haveLocalOffer, haveLocalPrAnswer, haveRemoteOffer, haveRemotePrAnswer
  case closed }
public enum RTCIceConnectionState { case new, checking, connected, completed, failed, disconnected, closed, count }
public enum RTCPeerConnectionState { case new, connecting, connected, disconnected, failed, closed }
public enum RTCIceGatheringState { case new, gathering, complete }
public enum RTCDataChannelState { case connecting, open, closing, closed }
public enum RTCSdpType { case offer, prAnswer, answer, rollback }

public class RTCAudioSessionConfiguration: NSObject {
  public var category = ""
  public var mode = ""
  public var categoryOptions: AVAudioSession.CategoryOptions = []
  public class func webRTC() -> Self { fatalError("stand-in") }
  public class func setWebRTC(_ configuration: RTCAudioSessionConfiguration) {}
}

public class RTCAudioSession: NSObject {
  public class func sharedInstance() -> Self { fatalError("stand-in") }
  public var useManualAudio = false
  public var isAudioEnabled = false
  public func audioSessionDidActivate(_ session: AVAudioSession) {}
  public func audioSessionDidDeactivate(_ session: AVAudioSession) {}
}

public class RTCConfiguration: NSObject {}
public class RTCDataChannelConfiguration: NSObject {}
public class RTCIceCandidate: NSObject {}
public class RTCMediaStream: NSObject {}
public class RTCRtpSender: NSObject {}
public class RTCAudioSource: NSObject {}

public class RTCMediaConstraints: NSObject {
  public init(mandatoryConstraints: [String: String]?, optionalConstraints: [String: String]?) {}
}

public class RTCMediaStreamTrack: NSObject {
  public var isEnabled = true
}
public class RTCAudioTrack: RTCMediaStreamTrack {}

public class RTCRtpReceiver: NSObject {
  public var track: RTCMediaStreamTrack? { nil }
}

public class RTCSessionDescription: NSObject {
  public let type: RTCSdpType
  public let sdp: String
  public init(type: RTCSdpType, sdp: String) {
    self.type = type
    self.sdp = sdp
  }
}

public class RTCDataBuffer: NSObject {
  public let data: Data
  public let isBinary: Bool
  public init(data: Data, isBinary: Bool) {
    self.data = data
    self.isBinary = isBinary
  }
}

@objc public protocol RTCDataChannelDelegate: NSObjectProtocol {
  func dataChannelDidChangeState(_ dataChannel: RTCDataChannel)
  func dataChannel(_ dataChannel: RTCDataChannel, didReceiveMessageWith buffer: RTCDataBuffer)
}

public class RTCDataChannel: NSObject {
  public weak var delegate: RTCDataChannelDelegate?
  public var readyState: RTCDataChannelState { .closed }
  @discardableResult public func sendData(_ data: RTCDataBuffer) -> Bool { false }
  public func close() {}
}

public protocol RTCPeerConnectionDelegate: NSObjectProtocol {
  func peerConnection(_ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState)
  func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream)
  func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream)
  func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection)
  func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState)
  func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceGatheringState)
  func peerConnection(_ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate)
  func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate])
  func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel)
  // Optional in the pod.
  func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCPeerConnectionState)
}

public class RTCPeerConnection: NSObject {
  public weak var delegate: RTCPeerConnectionDelegate?
  public var localDescription: RTCSessionDescription? { nil }
  public var iceGatheringState: RTCIceGatheringState { .new }
  public var receivers: [RTCRtpReceiver] { [] }
  public func dataChannel(forLabel label: String, configuration: RTCDataChannelConfiguration) -> RTCDataChannel? { nil }
  @discardableResult public func add(_ track: RTCMediaStreamTrack, streamIds: [String]) -> RTCRtpSender? { nil }
  public func offer(for constraints: RTCMediaConstraints,
                    completionHandler: ((RTCSessionDescription?, Error?) -> Void)? = nil) {}
  public func setLocalDescription(_ sdp: RTCSessionDescription, completionHandler: ((Error?) -> Void)? = nil) {}
  public func setRemoteDescription(_ sdp: RTCSessionDescription, completionHandler: ((Error?) -> Void)? = nil) {}
  public func close() {}
}

public class RTCPeerConnectionFactory: NSObject {
  public func audioSource(with constraints: RTCMediaConstraints?) -> RTCAudioSource { RTCAudioSource() }
  public func audioTrack(with source: RTCAudioSource, trackId: String) -> RTCAudioTrack { RTCAudioTrack() }
  public func peerConnection(
    with configuration: RTCConfiguration, constraints: RTCMediaConstraints, delegate: RTCPeerConnectionDelegate?
  ) -> RTCPeerConnection? { nil }
}
