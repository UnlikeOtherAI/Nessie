import Foundation

extension GeminiLiveClient {
    enum ReconnectDisposition {
        case scheduled
        case alreadyScheduled
        case unavailable
    }

    func hasDeclaredTool(_ name: String) -> Bool {
        setup.functionDeclarations.contains { declaration in
            (declaration as? [String: Any])?["name"] as? String == name
        }
    }

    func applyCatalogDeclarations(_ declarations: [Any]) {
        setup = GeminiSetup(
            voiceName: setup.voiceName,
            systemInstruction: setup.systemInstruction,
            functionDeclarations: declarations,
            seedTurns: setup.seedTurns
        )
    }

    func queueCatalogDeclarations(_ declarations: [Any]) {
        guard !isStopping else { return }
        applyCatalogDeclarations(declarations)
        messageStateLock.withLock { catalogReloadPending = true }
    }

    /// Gemini accepts changed declarations only in a resumed setup.
    func reloadCatalogIfReady() {
        let ready = messageStateLock.withLock { () -> Bool in
            guard catalogReloadPending, toolResponsesInFlight == 0,
                  resumableAfterToolResponses, sessionResumptionHandle != nil,
                  !isStopping, !isRotatingCredential else { return false }
            catalogReloadPending = false
            return true
        }
        guard ready else { return }
        Task { [weak self] in await self?.rotateCredential() }
    }

    @discardableResult
    func connectWebSocket(accessToken: String) -> Bool {
        messageStateLock.lock()
        guard !isStopping else {
            messageStateLock.unlock()
            return false
        }
        let previousTask = socketTask
        let previousSession = urlSession
        isSocketOpen = false
        isReadyForRealtimeInput = false

        // The credential travels in the query string, not a header. Google's
        // constrained endpoint wants `access_token`, and refuses `key` with a
        // 1007 close naming `CreateAuthToken` — a distinction only the live
        // service ever shows, and the one this repo's browser client already
        // paid for. Native could set a header instead; keeping one form means
        // one contract across both clients.
        guard let base = URL(string: websocketUrl),
              var components = URLComponents(url: base, resolvingAgainstBaseURL: false) else {
            messageStateLock.unlock()
            return false
        }
        components.queryItems = [URLQueryItem(name: "access_token", value: accessToken)]
        guard let url = components.url else {
            messageStateLock.unlock()
            return false
        }

        var request = URLRequest(url: url)
        request.timeoutInterval = 15
        let configuration = URLSessionConfiguration.ephemeral
        configuration.waitsForConnectivity = true
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        let session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
        let task = session.webSocketTask(with: request)
        self.urlSession = session
        self.socketTask = task
        replacementSetupTask?.cancel()
        replacementSetupTask = previousTask == nil ? nil : Task { [weak self, weak task] in
            do {
                try await Task.sleep(nanoseconds: 20_000_000_000)
            } catch {
                return
            }
            guard let self, let task else { return }
            self.messageStateLock.withLock {
                guard self.socketTask === task, !self.isStopping, !self.isRotatingCredential,
                      self.reconnectTask == nil, !self.isReadyForRealtimeInput else { return }
                self.finishAfterConnectionLoss(
                    "The voice service did not finish reconnecting.", fault: .connection
                )
            }
        }
        messageStateLock.unlock()
        task.resume()

        previousTask?.cancel(with: .goingAway, reason: nil)
        previousSession?.invalidateAndCancel()
        receiveLoop(task)
        emitStatus("Connecting to the voice service")
        return true
    }

    func receiveLoop(_ task: URLSessionWebSocketTask) {
        guard socketTask === task else { return }
        task.receive { [weak self, weak task] result in
            guard let self, let task else { return }
            self.messageStateLock.lock()
            guard self.socketTask === task, !self.isStopping, !self.didNotifyDisconnected else {
                self.messageStateLock.unlock()
                return
            }
            var shouldContinueReceiving = false
            switch result {
            case .failure(let error):
                self.isSocketOpen = false
                self.isReadyForRealtimeInput = false
                if self.isRotatingCredential {
                    self.messageStateLock.unlock()
                    return
                }
                if self.scheduleReconnect() == .unavailable {
                    self.finishAfterConnectionLoss(
                        "The call dropped.", fault: .unexpected(error, during: .connection)
                    )
                }
            case .success(let message):
                switch message {
                case .string(let text):
                    self.handleMessage(text)
                case .data(let data):
                    // Gemini answers in binary frames. Decode JSON directly from raw bytes
                    // to avoid an extra UTF-8 Data -> String -> Data copy on every audio frame.
                    self.handleMessageData(data)
                @unknown default:
                    break
                }
                shouldContinueReceiving = true
            }
            self.messageStateLock.unlock()
            if shouldContinueReceiving {
                self.receiveLoop(task)
            }
        }
    }

    @discardableResult
    func scheduleReconnect(immediate: Bool = false) -> ReconnectDisposition {
        if reconnectTask != nil || isRotatingCredential { return .alreadyScheduled }
        guard !isStopping, !didNotifyDisconnected,
              !accessToken.isEmpty,
              sessionResumptionHandle != nil,
              let credentialExpiresAt,
              credentialExpiresAt.timeIntervalSinceNow > 2 else {
            return .unavailable
        }

        isSocketOpen = false
        isReadyForRealtimeInput = false
        let attempt = reconnectAttempt
        reconnectAttempt += 1
        let delaySeconds = immediate ? 0 : min(pow(2.0, Double(attempt)), 8)
        emitStatus("Reconnecting")

        reconnectTask = Task { [weak self] in
            if delaySeconds > 0 {
                try? await Task.sleep(nanoseconds: UInt64(delaySeconds * 1_000_000_000))
            }
            guard let self else { return }
            self.messageStateLock.withLock {
                guard !Task.isCancelled, !self.isStopping else { return }
                self.reconnectTask = nil
                if !self.connectWebSocket(accessToken: self.accessToken) {
                    self.finishAfterConnectionLoss("The call could not reconnect.", fault: .connection)
                }
            }
        }
        return .scheduled
    }

    /// Rotates a minute before expiry, leaving room for a retry.
    ///
    /// On a default deployment the call's own 30-minute ceiling and Google's
    /// 30-minute credential expire together, so this timer normally never
    /// fires. It exists for the deployment that raises
    /// `NESSIE_VOICE_MAX_DURATION_MS` past the credential lifetime.
    func scheduleCredentialRotation() {
        credentialRotationTask?.cancel()
        credentialRotationTask = nil

        guard !isStopping, let credentialExpiresAt else { return }
        let delay = credentialExpiresAt.timeIntervalSinceNow - 60
        guard delay.isFinite else { return }
        let nanoseconds = max(0, delay) * 1_000_000_000
        guard nanoseconds < Double(UInt64.max) else { return }
        let sleepNanoseconds = UInt64(nanoseconds)
        credentialRotationTask = Task { [weak self] in
            if sleepNanoseconds > 0 {
                do {
                    try await Task.sleep(nanoseconds: sleepNanoseconds)
                } catch {
                    return
                }
            }
            guard let self, !Task.isCancelled, !self.isStopping else { return }
            await self.rotateCredential()
        }
    }

    func rotateCredential() async {
        var wasReady = false
        let started = messageStateLock.withLock {
            guard !isStopping, !isRotatingCredential, !didNotifyDisconnected else { return false }
            isRotatingCredential = true
            reconnectTask?.cancel()
            reconnectTask = nil
            wasReady = isReadyForRealtimeInput
            isReadyForRealtimeInput = false
            return true
        }
        guard started else { return }
        emitStatus("Refreshing the call")

        var lastError: Error?
        for attempt in 0..<3 {
            do {
                // Keep the old socket alive while provisioning: the voice
                // session id survives rotation, so late usage on the superseded
                // credential is still attributed to this one call.
                let credential = try await credentialProvider(true)
                let connected = messageStateLock.withLock {
                    guard !isStopping, !Task.isCancelled else {
                        isRotatingCredential = false
                        return false
                    }
                    apply(credential)
                    reconnectAttempt = 0
                    // Install the new task before cancelling the old one. The
                    // resumption handle survives so the conversation continues.
                    let connected = connectWebSocket(accessToken: credential.accessToken)
                    isRotatingCredential = false
                    if !connected {
                        finishAfterConnectionLoss("The call could not reconnect.", fault: .connection)
                    }
                    return connected
                }
                guard connected else { return }
                if isEndingForCredits {
                    isEndingForCredits = false
                    onEvent?(.credentialRenewed)
                }
                scheduleCredentialRotation()
                reloadCatalogIfReady()
                return
            } catch {
                if isStopping || Task.isCancelled {
                    messageStateLock.withLock { isRotatingCredential = false }
                    return
                }
                lastError = error
                if VoiceCreditEnding.refused(error) || isEndingForCredits {
                    keepCurrentCredential(wasReady: wasReady)
                    return
                }
                if attempt < 2 {
                    try? await Task.sleep(nanoseconds: UInt64(attempt + 1) * 1_000_000_000)
                }
            }
        }

        // Under the lock like every other write to these two: a close callback
        // racing this path would otherwise double-cancel.
        let (staleTask, staleSession) = messageStateLock.withLock {
            let task = socketTask
            socketTask = nil
            let session = urlSession
            urlSession = nil
            let fault = lastError.map { VoiceCallFault.unexpected($0, during: .connection) } ?? .connection
            finishAfterConnectionLoss("The call could not reconnect.", fault: fault)
            return (task, session)
        }
        staleTask?.cancel(with: .goingAway, reason: nil)
        staleSession?.invalidateAndCancel()
    }

    /// No credits for another credential: the call goes on over the one it has until that runs out.
    private func keepCurrentCredential(wasReady: Bool) {
        let expiry: Date? = messageStateLock.withLock {
            isRotatingCredential = false
            isReadyForRealtimeInput = wasReady && isSocketOpen
            // A socket that closed while we were asking was left for the new credential to replace.
            if !isSocketOpen { _ = scheduleReconnect(immediate: true) }
            guard !isEndingForCredits else { return nil }
            isEndingForCredits = true
            return credentialExpiresAt
        }
        if let expiry { onEvent?(.creditsExhausted(expiry)) }
    }

    func finishAfterConnectionLoss(_ message: String, fault: VoiceCallFault?) {
        guard !didNotifyDisconnected else { return }
        didNotifyDisconnected = true
        isSocketOpen = false
        isReadyForRealtimeInput = false
        reconnectTask?.cancel()
        reconnectTask = nil
        replacementSetupTask?.cancel()
        replacementSetupTask = nil
        credentialRotationTask?.cancel()
        credentialRotationTask = nil
        isRotatingCredential = false
        catalogReloadPending = false
        accessToken = ""
        credentialExpiresAt = nil
        sessionResumptionHandle = nil
        onEvent?(.failed(message, fault))
    }

    func urlSession(
        _ session: URLSession,
        webSocketTask: URLSessionWebSocketTask,
        didOpenWithProtocol protocol: String?
    ) {
        messageStateLock.lock()
        defer { messageStateLock.unlock() }
        guard socketTask === webSocketTask, !isStopping, !didNotifyDisconnected else { return }
        isSocketOpen = true
        isReadyForRealtimeInput = false
        sendSetup()
    }

    func urlSession(
        _ session: URLSession,
        webSocketTask: URLSessionWebSocketTask,
        didCloseWith closeCode: URLSessionWebSocketTask.CloseCode,
        reason: Data?
    ) {
        messageStateLock.lock()
        defer { messageStateLock.unlock() }
        guard socketTask === webSocketTask, !isStopping, !didNotifyDisconnected else { return }
        isSocketOpen = false
        isReadyForRealtimeInput = false
        if isRotatingCredential { return }
        if scheduleReconnect() == .unavailable {
            guard closeCode != .normalClosure else {
                guard !didNotifyDisconnected else { return }
                didNotifyDisconnected = true
                onEvent?(.disconnected)
                return
            }
            finishAfterConnectionLoss("The voice service closed the connection.", fault: .connection)
        }
    }
}
