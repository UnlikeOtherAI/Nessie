//! Agent-run real-model smoke; never prints credentials or accepts private audio.
use base64::{engine::general_purpose::STANDARD, Engine};
use nessie_dictation::Dictation;
use std::{
    path::PathBuf,
    thread,
    time::{Duration, Instant},
};

fn report_resident(stage: &str) {
    let pid = sysinfo::get_current_pid().expect("process id");
    let mut system = sysinfo::System::new();
    system.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[pid]), true);
    let bytes = system.process(pid).expect("recognizer process").memory();
    println!("{stage}: {} KiB resident", bytes / 1024);
}

fn main() {
    let directory = PathBuf::from(std::env::args().nth(1).expect("isolated model directory"));
    println!("Opening isolated dictation runtime");
    let model = Dictation::new(directory);
    println!("Starting verified model download");
    model.download().expect("begin download");
    println!("Download request accepted");
    let deadline = Instant::now() + Duration::from_secs(1800);
    loop {
        let status = model.status();
        assert!(Instant::now() < deadline, "model readiness deadline");
        assert!(
            !matches!(status.phase.as_str(), "error" | "unsupported"),
            "model failed: {:?}",
            status.error
        );
        if status.phase == "ready" {
            break;
        }
        println!(
            "{} {}/{}",
            status.phase, status.downloaded_bytes, status.total_bytes
        );
        thread::sleep(Duration::from_secs(10));
    }
    // Public upstream sample, never a person's microphone recording.
    let wav = reqwest::blocking::get("https://huggingface.co/csukuangfj2/sherpa-onnx-nemo-parakeet-unified-en-0.6b-int8-non-streaming/resolve/8c3a10fb13408c7a7054f6898958bf1c64a8d6c7/test_wavs/0.wav")
        .expect("sample request").error_for_status().expect("sample status").bytes().expect("sample bytes");
    assert_eq!(&wav[0..4], b"RIFF");
    let mut offset = 12;
    let mut pcm = None;
    while offset + 8 <= wav.len() {
        let size = u32::from_le_bytes(wav[offset + 4..offset + 8].try_into().unwrap()) as usize;
        if &wav[offset..offset + 4] == b"data" {
            pcm = Some(&wav[offset + 8..offset + 8 + size]);
            break;
        }
        offset += 8 + size + size % 2;
    }
    let audio = STANDARD.encode(pcm.expect("wave data"));
    report_resident("ready");
    let started = Instant::now();
    let text = model.transcribe(&audio).expect("transcription");
    assert!(
        text.to_lowercase().contains("phoebe"),
        "public sample transcript mismatch: {text}"
    );
    println!(
        "Recognized public sample in {:?}: {text}",
        started.elapsed()
    );
    report_resident("after first transcription");
    model.unload_if_idle(Duration::ZERO);
    report_resident("after idle release");
    assert_eq!(model.transcribe_segment(&audio).expect("cold continuous segment"), text);
    report_resident("after continuous segment");
    let service = model.set_local_api(true).expect("enable service");
    let client = reqwest::blocking::Client::new();
    let endpoint = service.service_url.unwrap();
    assert_eq!(client.post(&endpoint).send().unwrap().status(), 401);
    let token = model.service_token().unwrap();
    assert_eq!(client.post(&endpoint).bearer_auth("invalid").send().unwrap().status(), 401);
    assert_eq!(client.post(&endpoint).bearer_auth(&token).header("Host", "other.example")
        .send().unwrap().status(), 403);
    for audio in ["", "@@@@", "AA=="] {
        let response = client.post(&endpoint).bearer_auth(&token)
            .header("Content-Type", "application/json")
            .body(serde_json::json!({"audioBase64": audio}).to_string()).send().unwrap();
        assert_eq!(response.status(), 400, "invalid PCM must be refused");
    }
    assert_eq!(client.post(&endpoint).bearer_auth(&token)
        .header("Content-Type", "application/json")
        .body(serde_json::json!({"audioBase64": "A".repeat(2_400_000)}).to_string())
        .send().unwrap().status(), 413);
    assert_eq!(
        client
            .post(&endpoint)
            .bearer_auth(&token)
            .header("Origin", "https://example.com")
            .send()
            .unwrap()
            .status(),
        403
    );
    let body = serde_json::json!({"audioBase64": audio}).to_string();
    let response = client
        .post(&endpoint)
        .bearer_auth(&token)
        .header("Content-Type", "application/json")
        .body(body)
        .send()
        .unwrap();
    assert!(response.status().is_success());
    assert!(response.text().unwrap().to_lowercase().contains("phoebe"));
    let renewed = model.renew_local_api_key().unwrap();
    assert_eq!(renewed.service_url.as_deref(), Some(endpoint.as_str()), "a new key keeps the address");
    assert_eq!(client.post(&endpoint).bearer_auth(&token).send().unwrap().status(), 401);
    model.set_local_api(false).unwrap();
    model.set_enabled(false).unwrap();
    report_resident("after disable");
    assert!(model.transcribe(&audio).is_err());
    model.set_enabled(true).unwrap();
    println!("Local API: transcription, authorization, origin/host checks, PCM/body limits and key renewal and disabled-model refusal passed.");
}
