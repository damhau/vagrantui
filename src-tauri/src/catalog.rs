//! Search the public Vagrant box catalog (vagrantcloud.com, now served through
//! HashiCorp Cloud Platform). The API sends no CORS headers, so the WebView
//! can't call it directly; requests go through here.

use serde::{Deserialize, Serialize};
use std::sync::OnceLock;
use std::time::Duration;

const SEARCH_URL: &str = "https://vagrantcloud.com/api/v2/search";
const PAGE_SIZE: u32 = 20;
const PROVIDERS: &[&str] = &["hyperv", "virtualbox", "vmware_desktop", "libvirt", "parallels", "docker", "qemu"];
const SORTS: &[&str] = &["downloads", "updated", "created"];

#[derive(Debug, Deserialize)]
struct RawResponse {
    #[serde(default)]
    boxes: Vec<RawBox>,
}

#[derive(Debug, Deserialize)]
struct RawBox {
    tag: String,
    #[serde(default)]
    username: String,
    #[serde(default)]
    name: String,
    /// The API returns a string ("6820667"), older responses a number.
    #[serde(default)]
    downloads: serde_json::Value,
    updated_at: Option<String>,
    short_description: Option<String>,
    current_version: Option<RawVersion>,
}

#[derive(Debug, Deserialize)]
struct RawVersion {
    version: String,
    #[serde(default)]
    providers: Vec<RawProvider>,
}

#[derive(Debug, Deserialize)]
struct RawProvider {
    name: String,
    architecture: Option<String>,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CatalogProvider {
    pub name: String,
    /// `None` when the catalog says "unknown".
    pub architecture: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogBox {
    pub tag: String,
    pub username: String,
    pub name: String,
    pub downloads: u64,
    pub updated_at: Option<String>,
    pub description: String,
    pub version: Option<String>,
    pub providers: Vec<CatalogProvider>,
}

fn parse(body: &str) -> Result<Vec<CatalogBox>, String> {
    let raw: RawResponse = serde_json::from_str(body).map_err(|e| format!("Unexpected answer from the box catalog: {e}"))?;
    Ok(raw
        .boxes
        .into_iter()
        .map(|b| {
            let downloads = match &b.downloads {
                serde_json::Value::Number(n) => n.as_u64().unwrap_or(0),
                serde_json::Value::String(s) => s.parse().unwrap_or(0),
                _ => 0,
            };
            let (version, providers) = match b.current_version {
                Some(v) => (
                    Some(v.version),
                    v.providers
                        .into_iter()
                        .map(|p| CatalogProvider {
                            name: p.name,
                            architecture: p.architecture.filter(|a| !a.is_empty() && a != "unknown"),
                        })
                        .collect(),
                ),
                None => (None, Vec::new()),
            };
            CatalogBox {
                tag: b.tag,
                username: b.username,
                name: b.name,
                downloads,
                updated_at: b.updated_at,
                description: b.short_description.unwrap_or_default().trim().to_string(),
                version,
                providers,
            }
        })
        .collect())
}

fn client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    if let Some(c) = CLIENT.get() {
        return Ok(c);
    }
    let c = reqwest::Client::builder()
        .user_agent(concat!("Vagrantui/", env!("CARGO_PKG_VERSION"), " (+https://github.com/damhau/vagrantui)"))
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| format!("Could not set up HTTPS: {e}"))?;
    Ok(CLIENT.get_or_init(|| c))
}

/// One page (20 boxes) of catalog results. An empty query lists everything.
#[tauri::command]
pub async fn catalog_search(
    query: String,
    provider: Option<String>,
    sort: String,
    page: u32,
) -> Result<Vec<CatalogBox>, String> {
    let query: String = query.trim().chars().take(100).collect();
    let sort = if SORTS.contains(&sort.as_str()) { sort } else { "downloads".into() };
    let page = page.clamp(1, 50);
    let mut params: Vec<(&str, String)> = vec![
        ("q", query),
        ("sort", sort),
        ("order", "desc".into()),
        ("limit", PAGE_SIZE.to_string()),
        ("page", page.to_string()),
    ];
    if let Some(p) = provider.filter(|p| !p.is_empty()) {
        if !PROVIDERS.contains(&p.as_str()) {
            return Err(format!("Unknown provider {p}"));
        }
        params.push(("provider", p));
    }

    let response = client()?
        .get(SEARCH_URL)
        .query(&params)
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                "The box catalog (vagrantcloud.com) did not answer in time.".to_string()
            } else {
                format!("Could not reach the box catalog (vagrantcloud.com). Check your internet connection. ({e})")
            }
        })?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("The box catalog answered with an error ({status})."));
    }
    let body = response.text().await.map_err(|e| e.to_string())?;
    parse(&body)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_catalog_answer() {
        let body = r#"{"boxes":[
          {"tag":"generic/ubuntu2204","username":"generic","name":"ubuntu2204","downloads":"297266",
           "updated_at":"2024-01-16T00:00:00.000Z","short_description":" Basic Ubuntu 22.04 ",
           "current_version":{"version":"4.3.12","providers":[
             {"name":"hyperv","architecture":"amd64"},{"name":"virtualbox","architecture":"unknown"}]}},
          {"tag":"someone/empty","username":"someone","name":"empty","downloads":12,"current_version":null}
        ]}"#;
        let b = parse(body).unwrap();
        assert_eq!(b.len(), 2);
        assert_eq!(b[0].downloads, 297266);
        assert_eq!(b[0].description, "Basic Ubuntu 22.04");
        assert_eq!(b[0].version.as_deref(), Some("4.3.12"));
        assert_eq!(b[0].providers[0], CatalogProvider { name: "hyperv".into(), architecture: Some("amd64".into()) });
        assert_eq!(b[0].providers[1].architecture, None);
        assert_eq!(b[1].downloads, 12);
        assert!(b[1].version.is_none() && b[1].providers.is_empty());
        assert!(parse("not json").is_err());
    }
}
