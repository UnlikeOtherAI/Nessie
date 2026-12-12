use super::*;
use axum::body::to_bytes;
use tower::ServiceExt;

#[derive(Default)]
struct Memory(Mutex<Vec<(String, String)>>);
impl Devices for Memory {
    fn known(&self, token_hash: &str) -> bool {
        self.0.lock().unwrap().iter().any(|(_, hash)| hash == token_hash)
    }
    fn add(&self, name: &str, token_hash: &str) -> Result<(), String> {
        self.0.lock().unwrap().push((name.into(), token_hash.into()));
        Ok(())
    }
}
struct Fixture {
    app: Router,
    pairing: Arc<Mutex<Pairing>>,
    devices: Arc<Memory>,
    typed: Arc<Mutex<Vec<String>>>,
}
fn fixture() -> Fixture {
    let devices = Arc::new(Memory::default());
    let typed = Arc::new(Mutex::new(Vec::new()));
    let pairing = Arc::new(Mutex::new(Pairing::default()));
    let record = typed.clone();
    let app = router(Shared {
        devices: devices.clone(),
        pairing: pairing.clone(),
        typist: Arc::new(move |input| {
            record.lock().unwrap().push(match input {
                Input::Text(text) => text,
                Input::Key(key) => format!("{key:?}"),
            });
            Ok(())
        }),
        changed: Arc::new(|| {}),
        id: "machine".into(),
        name: "Desk".into(),
    });
    Fixture { app, pairing, devices, typed }
}
fn request(method: &str, path: &str, token: Option<&str>, body: serde_json::Value) -> Request<Body> {
    let mut builder = Request::builder()
        .method(method)
        .uri(path)
        .header("content-type", "application/json");
    if let Some(token) = token {
        builder = builder.header("authorization", format!("Bearer {token}"));
    }
    builder.body(Body::from(body.to_string())).unwrap()
}
async fn send(app: &Router, request: Request<Body>) -> (StatusCode, serde_json::Value) {
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null))
}
fn runtime() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap()
}

#[test]
fn pairing_issues_a_token_that_unlocks_typing() {
    runtime().block_on(async {
        let f = fixture();
        let code = f.pairing.lock().unwrap().offer(Instant::now()).unwrap().code.clone();
        let pair = serde_json::json!({ "code": code, "deviceName": "Ondrej's iPhone" });
        let (status, body) = send(&f.app, request("POST", "/v1/pair", None, pair.clone())).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!((body["id"].as_str(), body["name"].as_str()), (Some("machine"), Some("Desk")));
        let token = body["deviceToken"].as_str().unwrap().to_owned();
        assert_eq!(token.len(), 64);
        let stored = f.devices.0.lock().unwrap().clone();
        assert_eq!(stored, vec![("Ondrej's iPhone".to_owned(), digest(&token))]);
        // Single use: the same code cannot pair a second phone.
        let (status, _) = send(&f.app, request("POST", "/v1/pair", None, pair)).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);

        let (status, body) = send(&f.app, request("GET", "/v1/hello", Some(&token), serde_json::json!({}))).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body, serde_json::json!({ "id": "machine", "name": "Desk", "v": 1 }));
        let (status, _) = send(&f.app, request("POST", "/v1/type", Some(&token), serde_json::json!({ "text": "hello" }))).await;
        assert_eq!(status, StatusCode::NO_CONTENT);
        let (status, _) = send(&f.app, request("POST", "/v1/key", Some(&token), serde_json::json!({ "key": "enter" }))).await;
        assert_eq!(status, StatusCode::NO_CONTENT);
        assert_eq!(*f.typed.lock().unwrap(), vec!["hello".to_owned(), "Enter".to_owned()]);
        let (status, _) = send(&f.app, request("POST", "/v1/key", Some(&token), serde_json::json!({ "key": "delete" }))).await;
        assert!(status.is_client_error());
    });
}

#[test]
fn missing_or_unknown_tokens_and_browsers_are_refused() {
    runtime().block_on(async {
        let f = fixture();
        let text = serde_json::json!({ "text": "x" });
        for token in [None, Some("short"), Some(&"f".repeat(64)[..])] {
            for (method, path) in [("GET", "/v1/hello"), ("POST", "/v1/type"), ("POST", "/v1/key")] {
                let (status, _) = send(&f.app, request(method, path, token, text.clone())).await;
                assert_eq!(status, StatusCode::UNAUTHORIZED, "{method} {path} {token:?}");
            }
        }
        f.devices.add("Phone", &digest(&"a".repeat(64))).unwrap();
        let mut browser = request("POST", "/v1/type", Some(&"a".repeat(64)), text);
        browser.headers_mut().insert("origin", "https://example.com".parse().unwrap());
        assert_eq!(send(&f.app, browser).await.0, StatusCode::FORBIDDEN);
        assert!(f.typed.lock().unwrap().is_empty());
    });
}

#[test]
fn wrong_codes_are_rate_limited_and_bodies_are_bounded() {
    runtime().block_on(async {
        let f = fixture();
        let secret = f.pairing.lock().unwrap().offer(Instant::now()).unwrap().secret.clone();
        let wrong = serde_json::json!({ "code": "000000x", "deviceName": "Guess" });
        for _ in 0..5 {
            assert_eq!(send(&f.app, request("POST", "/v1/pair", None, wrong.clone())).await.0, StatusCode::UNAUTHORIZED);
        }
        assert_eq!(send(&f.app, request("POST", "/v1/pair", None, wrong)).await.0, StatusCode::TOO_MANY_REQUESTS);
        let right = serde_json::json!({ "code": secret, "deviceName": "Phone" });
        assert_eq!(send(&f.app, request("POST", "/v1/pair", None, right)).await.0, StatusCode::TOO_MANY_REQUESTS);

        f.devices.add("Phone", &digest(&"b".repeat(64))).unwrap();
        let large = serde_json::json!({ "text": "x".repeat(MAX_BODY) });
        let (status, _) = send(&f.app, request("POST", "/v1/type", Some(&"b".repeat(64)), large)).await;
        assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
        assert!(f.typed.lock().unwrap().is_empty());
    });
}

#[test]
fn the_listener_serves_pinned_https() {
    let directory = std::env::temp_dir().join(format!("nessie-receiver-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&directory);
    let identity = crate::lan::identity(&directory).unwrap();
    let fingerprint = identity.fingerprint.clone();
    let typed = Arc::new(Mutex::new(Vec::new()));
    let record = typed.clone();
    let receiver = start(Setup {
        devices: Arc::new(Memory::default()),
        identity,
        typist: Arc::new(move |input| {
            if let Input::Text(text) = input {
                record.lock().unwrap().push(text);
            }
            Ok(())
        }),
        changed: Arc::new(|| {}),
        id: "machine".into(),
        name: "Desk".into(),
        advertise: false,
    })
    .unwrap();
    assert_eq!(receiver.fingerprint, fingerprint);
    let code = receiver.pairing.lock().unwrap().offer(Instant::now()).unwrap().code.clone();
    // The phone pins the fingerprint; this client only needs to accept the self-signed chain.
    let client = reqwest::blocking::Client::builder()
        .danger_accept_invalid_certs(true)
        .build()
        .unwrap();
    let base = format!("https://127.0.0.1:{}", receiver.port);
    let paired: serde_json::Value = serde_json::from_str(
        &client
            .post(format!("{base}/v1/pair"))
            .header("content-type", "application/json")
            .body(serde_json::json!({ "code": code, "deviceName": "Phone" }).to_string())
            .send()
            .unwrap()
            .text()
            .unwrap(),
    )
    .unwrap();
    let token = paired["deviceToken"].as_str().unwrap();
    let response = client
        .post(format!("{base}/v1/type"))
        .bearer_auth(token)
        .header("content-type", "application/json")
        .body(serde_json::json!({ "text": "over the network" }).to_string())
        .send()
        .unwrap();
    assert_eq!(response.status().as_u16(), 204);
    assert_eq!(*typed.lock().unwrap(), vec!["over the network".to_owned()]);
    let plain = reqwest::blocking::get(format!("http://127.0.0.1:{}/v1/hello", receiver.port));
    assert!(plain.is_err(), "plain HTTP is never served");
    drop(receiver);
    std::fs::remove_dir_all(directory).unwrap();
}
