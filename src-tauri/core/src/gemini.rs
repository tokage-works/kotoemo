//! Gemini に言葉を送ってベクトルをもらう。キーと言葉はエラーにもログにも入れない。

use serde::Serialize;
use std::sync::OnceLock;
use std::time::Duration;
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};

const BASE: &str = "https://generativelanguage.googleapis.com/v1beta/models";
const TIMEOUT: Duration = Duration::from_secs(8);

/// 意味検索ができなかった理由。文にするのは画面の側
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Failure {
    NoKey,
    BadKey,
    Quota,
    Offline,
    Server,
    /// PC 内のモデルを読めないか、動かせない
    Model,
}

fn classify(status: u16, body: &str) -> Failure {
    match status {
        401 | 403 => Failure::BadKey,
        400 if body.contains("API_KEY_INVALID") || body.contains("API key") => Failure::BadKey,
        429 => Failure::Quota,
        _ => Failure::Server,
    }
}

fn parse(body: &str, dim: usize) -> Result<Vec<f32>, Failure> {
    let json: serde_json::Value = serde_json::from_str(body).map_err(|_| Failure::Server)?;
    let values: Vec<f32> = json["embedding"]["values"]
        .as_array()
        .map(|a| a.iter().filter_map(|v| v.as_f64()).map(|v| v as f32).collect())
        .unwrap_or_default();
    if values.len() == dim {
        Ok(values)
    } else {
        Err(Failure::Server)
    }
}

/// 接続を使い回すので、1 つだけ作る
fn agent() -> &'static ureq::Agent {
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    AGENT.get_or_init(|| {
        let tls = TlsConfig::builder()
            .provider(TlsProvider::NativeTls)
            .root_certs(RootCerts::PlatformVerifier)
            .build();
        ureq::Agent::config_builder()
            .timeout_global(Some(TIMEOUT))
            .http_status_as_error(false)
            .tls_config(tls)
            .build()
            .into()
    })
}

pub fn embed(key: &str, model: &str, dim: usize, text: &str) -> Result<Vec<f32>, Failure> {
    if key.is_empty() {
        return Err(Failure::NoKey);
    }
    // 全角文字などが混じると送信そのものに失敗し、通信の問題と見分けられなくなる
    if !key.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(Failure::BadKey);
    }
    let body = serde_json::json!({
        "model": format!("models/{model}"),
        "content": { "parts": [{ "text": text }] },
        "outputDimensionality": dim,
    });
    let mut res = agent()
        .post(format!("{BASE}/{model}:embedContent"))
        .header("x-goog-api-key", key)
        .send_json(&body)
        .map_err(|_| Failure::Offline)?;
    let status = res.status().as_u16();
    let text = res.body_mut().read_to_string().map_err(|_| Failure::Offline)?;
    if status == 200 {
        parse(&text, dim)
    } else {
        Err(classify(status, &text))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_failures() {
        assert_eq!(
            classify(400, r#"{"error":{"details":[{"reason":"API_KEY_INVALID"}]}}"#),
            Failure::BadKey
        );
        assert_eq!(classify(403, ""), Failure::BadKey);
        assert_eq!(classify(429, ""), Failure::Quota);
        assert_eq!(classify(400, "bad argument"), Failure::Server);
        assert_eq!(classify(503, ""), Failure::Server);
    }

    #[test]
    fn a_key_with_other_letters_is_a_bad_key() {
        assert_eq!(embed("AIza…（自分用）", "m", 3, "a"), Err(Failure::BadKey));
        assert_eq!(embed("AIza abc", "m", 3, "a"), Err(Failure::BadKey));
    }

    #[test]
    fn rejects_a_vector_of_another_size() {
        assert_eq!(
            parse(r#"{"embedding":{"values":[0.5,1]}}"#, 2),
            Ok(vec![0.5, 1.0])
        );
        assert_eq!(
            parse(r#"{"embedding":{"values":[0.5,1]}}"#, 3),
            Err(Failure::Server)
        );
        assert_eq!(parse("not json", 3), Err(Failure::Server));
    }

    #[test]
    fn no_key_does_not_reach_the_network() {
        assert_eq!(embed("", "m", 3, "x"), Err(Failure::NoKey));
    }
}
