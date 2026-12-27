@preconcurrency import AVFoundation
import NessieComputerLink
import NessieUI
import SwiftUI

/// LAN phone-to-computer keyboard view backed directly by `ComputerLink` actor (zero Expo bridge),
/// including manual 6-digit pairing, `AVCaptureSession` QR pairing, and live remote typing.
public struct PhoneKeyboardView: View {
  private struct DiscoveredComputer: Identifiable, Equatable {
    let id: String
    let name: String
    let host: String
    let port: Int
  }

  @ObservedObject var core: AppCore
  @State private var link = ComputerLink()
  @State private var pairedName: String?
  @State private var connected = false
  @State private var statusMessage: String?
  @State private var scanning = false
  @State private var computers: [DiscoveredComputer] = []
  @State private var selectedComputer: DiscoveredComputer?
  @State private var fingerprint: String?
  @State private var pairingCode = ""
  @State private var busy = false
  @State private var typedText = ""
  @State private var showQRScanner = false

  public var body: some View {
    NessieScreen(surface: .grouped) {
      if let msg = statusMessage, !msg.isEmpty {
        NessieNotice(msg, tone: connected ? .success : .info)
          .nessiePageMargin()
      }

      if let name = pairedName {
        connectedSection(computerName: name)
      } else {
        discoverySection
      }
    }
    .sheet(isPresented: $showQRScanner) {
      QRScannerSheet { payload in
        showQRScanner = false
        handleQRCode(payload)
      } onClose: {
        showQRScanner = false
      }
    }
    .task {
      await loadPaired()
    }
  }

  @ViewBuilder private func connectedSection(computerName: String) -> some View {
    NessieSection(computerName) {
      NessieValueRow(
        core.copy.keyboard("status"),
        value: core.copy.keyboard(connected ? "connected" : "disconnected"),
        tone: connected ? .success : .warning
      )
    }

    VStack(spacing: NessieSpace.s12) {
      if !connected {
        NessieButton(
          core.copy.keyboard("reconnect"), icon: .refresh, variant: .primary, fullWidth: true, isLoading: busy
        ) {
          Task { await reconnect() }
        }
      } else {
        NessieTextArea(core.copy.keyboard("typePlaceholder"), text: $typedText, minLines: 2, maxLines: 5)
        NessieButton(core.copy.keyboard("send"), variant: .primary, fullWidth: true) {
          let toSend = typedText
          typedText = ""
          Task { await sendText(toSend) }
        }
        .disabled(typedText.isEmpty)

        HStack(spacing: NessieSpace.s8) {
          NessieButton("Enter", size: .compact) { Task { await sendKey("enter") } }
          NessieButton("Tab", size: .compact) { Task { await sendKey("tab") } }
          NessieButton("Esc", size: .compact) { Task { await sendKey("escape") } }
          NessieButton("⌫", size: .compact) { Task { await sendKey("backspace") } }
        }
      }

      NessieButton(core.copy.keyboard("forget"), variant: .plain, destructive: true) {
        Task {
          await link.forget()
          pairedName = nil
          connected = false
          statusMessage = nil
        }
      }
    }
    .nessiePageMargin()
  }

  @ViewBuilder private var discoverySection: some View {
    VStack(spacing: NessieSpace.s12) {
      NessieButton(
        core.copy.keyboard("scanQR"), icon: .qr, variant: .primary, fullWidth: true
      ) {
        showQRScanner = true
      }
      NessieButton(
        core.copy.keyboard("findComputers"), icon: .computer, variant: .secondary, fullWidth: true, isLoading: scanning
      ) {
        Task { await discover() }
      }
    }
    .nessiePageMargin()

    if !computers.isEmpty {
      NessieSection(core.copy.keyboard("nearby")) {
        ForEach(computers) { comp in
          NessieListRow(
            comp.name,
            subtitle: "\(comp.host):\(comp.port)",
            accessory: selectedComputer?.id == comp.id ? .check : .chevron,
            action: { Task { await selectComputer(comp) } }
          )
        }
      }
    }

    if let target = selectedComputer {
      VStack(spacing: NessieSpace.s12) {
        if let fp = fingerprint {
          NessieValueRow(core.copy.keyboard("fingerprint"), value: String(fp.prefix(16)), isMonospaced: true)
        }
        NessieFormField(core.copy.keyboard("pairingCode"), isRequired: true) {
          NessieTextField("000000", text: $pairingCode)
            .keyboardType(.numberPad)
        }
        NessieButton(
          core.copy.keyboard("pair"), variant: .primary, fullWidth: true, isLoading: busy
        ) {
          Task { await pair(target) }
        }
        .disabled(pairingCode.trimmingCharacters(in: .whitespaces).isEmpty || fingerprint == nil || busy)
      }
      .nessiePageMargin()
    }
  }

  private func loadPaired() async {
    guard let info = await link.paired(), let name = info["name"] as? String else { return }
    pairedName = name
    await reconnect()
  }

  private func discover() async {
    scanning = true
    statusMessage = nil
    let result = await link.discover(seconds: 3)
    let raw = result["computers"] as? [[String: Any]] ?? []
    computers = raw.compactMap { row in
      guard let id = row["id"] as? String, let name = row["name"] as? String,
            let host = row["host"] as? String, let port = row["port"] as? Int else { return nil }
      return DiscoveredComputer(id: id, name: name, host: host, port: port)
    }
    if result["denied"] as? Bool == true { statusMessage = core.copy.keyboard("denied") }
    scanning = false
  }

  private func selectComputer(_ comp: DiscoveredComputer) async {
    selectedComputer = comp
    fingerprint = await link.probe(host: comp.host, port: comp.port)
  }

  private func pair(_ comp: DiscoveredComputer) async {
    guard let fp = fingerprint else { return }
    busy = true
    let res = await link.pair(
      host: comp.host, port: comp.port, id: comp.id, fingerprint: fp,
      code: pairingCode.trimmingCharacters(in: .whitespaces)
    )
    busy = false
    if (res["status"] as? String) == "ok" {
      pairedName = (res["name"] as? String) ?? comp.name
      connected = true
      selectedComputer = nil
      pairingCode = ""
      statusMessage = nil
    } else {
      statusMessage = res["status"] as? String
    }
  }

  private func reconnect() async {
    busy = true
    let res = await link.connect()
    busy = false
    let status = res["status"] as? String ?? "unreachable"
    connected = (status == "ok")
    if status == "unpaired" { pairedName = nil }
    statusMessage = connected ? nil : status
  }

  private func sendText(_ text: String) async {
    let status = await link.type(text)
    if status != "ok" {
      connected = false
      statusMessage = status
    }
  }

  private func sendKey(_ key: String) async {
    let status = await link.key(key)
    if status != "ok" {
      connected = false
      statusMessage = status
    }
  }

  private func handleQRCode(_ payload: String) {
    let json = JSONValue.decode(payload)
    let host = json["host"].text, id = json["id"].text, fp = json["fingerprint"].text, code = json["code"].text
    let port = json["port"].intValue
    guard !host.isEmpty, !id.isEmpty, !fp.isEmpty, !code.isEmpty, port > 0 else { return }
    let name = json["name"].text.isEmpty ? id : json["name"].text
    let comp = DiscoveredComputer(id: id, name: name, host: host, port: port)
    selectedComputer = comp
    fingerprint = fp
    pairingCode = code
    Task { await pair(comp) }
  }
}

private struct QRScannerSheet: UIViewControllerRepresentable {
  let onCode: (String) -> Void
  let onClose: () -> Void

  func makeUIViewController(context: Context) -> QRScannerViewController {
    let vc = QRScannerViewController()
    vc.onCode = onCode
    vc.onClose = onClose
    return vc
  }

  func updateUIViewController(_ uiViewController: QRScannerViewController, context: Context) {}
}

@MainActor
private final class QRScannerViewController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
  var onCode: ((String) -> Void)?
  var onClose: (() -> Void)?
  private var captureSession: AVCaptureSession?
  private var handled = false

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .black
    let session = AVCaptureSession()
    guard let device = AVCaptureDevice.default(for: .video),
          let input = try? AVCaptureDeviceInput(device: device),
          session.canAddInput(input) else { return }
    session.addInput(input)
    let output = AVCaptureMetadataOutput()
    guard session.canAddOutput(output) else { return }
    session.addOutput(output)
    output.setMetadataObjectsDelegate(self, queue: .main)
    output.metadataObjectTypes = [.qr]
    let preview = AVCaptureVideoPreviewLayer(session: session)
    preview.videoGravity = .resizeAspectFill
    preview.frame = view.bounds
    view.layer.addSublayer(preview)
    captureSession = session
    DispatchQueue.global(qos: .userInitiated).async { session.startRunning() }
  }

  override func viewWillDisappear(_ animated: Bool) {
    super.viewWillDisappear(animated)
    captureSession?.stopRunning()
  }

  nonisolated func metadataOutput(
    _ output: AVCaptureMetadataOutput,
    didOutput metadataObjects: [AVMetadataObject],
    from connection: AVCaptureConnection
  ) {
    guard let obj = metadataObjects.first as? AVMetadataMachineReadableCodeObject,
          let value = obj.stringValue else { return }
    Task { @MainActor [weak self] in
      guard let self, !self.handled else { return }
      self.handled = true
      self.captureSession?.stopRunning()
      self.onCode?(value)
    }
  }
}
