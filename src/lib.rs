//! iOS asset catalogs: the `catalog` custom editor opens on any `Contents.json` of an
//! `.xcassets` folder and draws the whole catalog (web page in `web-src/`); this code
//! lists the catalog's files, reads them for the page, and runs `actool` to validate.

use std::collections::{HashMap, HashSet};

use openidea_plugin::host;
use openidea_plugin::views::{Body, Button, ListItem, View, ViewEvent, Viewport, Views};
use openidea_plugin::{
    Context, Diagnostic, Error, Invocation, NotificationLevel, PickItem, Plugin, Position, Project, Range, Severity,
    register_plugin,
};
use serde_json::{Map, Value, json};

pub const EDITOR: &str = "catalog";
pub const LIST: &str = "catalogs";
const EXT: &str = ".xcassets";
/// Images larger than this are not sent to the page (it shows their name only).
const MAX_IMAGE: usize = 4 << 20;

#[derive(Default)]
pub struct Assets {
    /// Catalog → the files we published problems on, so the next run clears them.
    published: HashMap<String, Vec<String>>,
}

/// The `.xcassets` folder `path` is in (or is), if any.
pub fn catalog_of(path: &str) -> Option<&str> {
    let end = path.find(&format!("{EXT}/")).map(|i| i + EXT.len()).or_else(|| path.ends_with(EXT).then_some(path.len()))?;
    Some(&path[..end])
}

/// `globset` pattern for the files under `dir` (relative): its metacharacters escaped.
pub fn glob_under(dir: &str) -> String {
    let mut out = String::new();
    for c in dir.chars() {
        if "*?[]{}\\".contains(c) {
            out.push('\\');
        }
        out.push(c);
    }
    out + "/**"
}

/// One problem in `actool --output-format human-readable-text` output.
#[derive(Debug, PartialEq, Eq, Hash, Clone)]
pub struct Problem {
    /// The asset folder relative to the catalog (`Icons/Star.imageset`), empty for the catalog itself.
    pub asset: String,
    pub severity: &'static str,
    pub message: String,
}

/// Lines under `/* com.apple.actool.*errors|warnings|notices */` headers:
/// `/x/A.xcassets:./Icons/Star.imageset/[universal][][][2x]…: warning: The file …`
/// or `/x/A.xcassets: error: …`. Repeats (actool prints some several times) are dropped.
pub fn parse_actool(text: &str) -> Vec<Problem> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let mut in_problems = false;
    for line in text.lines() {
        if let Some(header) = line.strip_prefix("/* ").and_then(|l| l.strip_suffix(" */")) {
            in_problems = ["errors", "warnings", "notices"].iter().any(|k| header.ends_with(k));
            continue;
        }
        if !in_problems {
            continue;
        }
        let Some((at, severity, message)) = [(": error: ", "error"), (": warning: ", "warning"), (": note: ", "note")]
            .iter()
            .filter_map(|(sep, sev)| line.find(sep).map(|i| (i, sep, *sev)))
            .min_by_key(|(i, _, _)| *i)
            .map(|(i, sep, sev)| (&line[..i], sev, &line[i + sep.len()..]))
        else {
            continue;
        };
        // `:./Icons/Star.imageset/[universal]…` → `Icons/Star.imageset`
        let asset = at
            .split_once(":./")
            .map(|(_, rel)| {
                rel.split('/')
                    .take_while(|c| !c.is_empty() && !c.starts_with('[') && !c.starts_with('('))
                    .collect::<Vec<_>>()
                    .join("/")
            })
            .unwrap_or_default();
        let p = Problem { asset, severity, message: message.trim().to_owned() };
        if seen.insert(p.clone()) {
            out.push(p);
        }
    }
    out
}

/// The catalogs of a project: folders ending in `.xcassets` that hold a `Contents.json`.
fn catalogs(project: &Project) -> Vec<String> {
    let mut out: Vec<String> = project
        .find_files("**/*.xcassets/Contents.json", 200)
        .unwrap_or_default()
        .into_iter()
        .filter_map(|p| p.strip_suffix("/Contents.json").map(str::to_owned))
        .collect();
    out.sort();
    out
}

fn base64(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for c in bytes.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            out.push(if i <= c.len() { T[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' });
        }
    }
    out
}

fn mime(file: &str) -> &'static str {
    match file.rsplit('.').next().unwrap_or_default().to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "heic" => "image/heic",
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        _ => "application/octet-stream",
    }
}

fn post(msg: Value) {
    let _ = host::post_view_message(EDITOR, &msg.to_string());
}

fn project_for(path: &str, ctx: &Invocation) -> Result<Project, Error> {
    host::project_of(path).or_else(|| ctx.project()).ok_or_else(|| Error::Invalid(format!("{path} isn't in an open project")))
}

impl Assets {
    /// The page asked for its catalog: every file under it and every Contents.json's text.
    fn load(doc: &Value, ctx: &Invocation) -> Result<(), Error> {
        let path = ctx.editor().map(|e| e.path()).unwrap_or_default();
        let Some(catalog) = catalog_of(&path) else {
            post(json!({ "op": "none", "doc": doc, "path": path }));
            return Ok(());
        };
        let project = project_for(catalog, ctx)?;
        let root = project.root()?;
        let rel = catalog.strip_prefix(&format!("{root}/")).unwrap_or(catalog);
        // ponytail: at most 20000 files per catalog; a bigger one shows what was listed
        let files = project.find_files(&glob_under(rel), 20_000)?;
        let mut contents = Map::new();
        let mut names = Vec::new();
        for f in &files {
            let Some(inner) = f.strip_prefix(&format!("{catalog}/")) else { continue };
            if inner == "Contents.json" || inner.ends_with("/Contents.json") {
                contents.insert(inner.to_owned(), project.read_file(f).unwrap_or_default().into());
            } else {
                names.push(inner.to_owned());
            }
        }
        let selected = path.strip_prefix(&format!("{catalog}/")).and_then(|p| p.strip_suffix("Contents.json")).unwrap_or("");
        post(json!({
            "op": "catalog", "doc": doc, "catalog": catalog,
            "selected": selected.trim_end_matches('/'), "files": names, "contents": contents,
        }));
        Ok(())
    }

    /// Image files (catalog-relative) as data URLs, one message each.
    fn images(doc: &Value, catalog: &str, files: &[Value], ctx: &Invocation) -> Result<(), Error> {
        let project = project_for(catalog, ctx)?;
        for file in files.iter().filter_map(Value::as_str).take(2000) {
            if file.split('/').any(|c| c == "..") {
                continue;
            }
            let msg = match project.read_bytes(&format!("{catalog}/{file}")) {
                Ok(b) if b.len() > MAX_IMAGE => json!({ "error": format!("{} KB, too large to preview", b.len() >> 10) }),
                Ok(b) => json!({ "url": format!("data:{};base64,{}", mime(file), base64(&b)), "bytes": b.len() }),
                Err(e) => json!({ "error": e.to_string() }),
            };
            let mut msg = msg;
            msg["op"] = "image".into();
            msg["doc"] = doc.clone();
            msg["file"] = file.into();
            post(msg);
        }
        Ok(())
    }

    /// `actool` into a throwaway folder; its problems go to Problems (on each asset's
    /// Contents.json) and back to the page.
    fn validate(&mut self, catalog: &str, ctx: &Invocation) -> Result<Vec<Problem>, Error> {
        let project = project_for(catalog, ctx)?;
        let _task = host::begin_task("Validating asset catalog", false);
        // `xcrun` runs PATH programs too: no extra grants for mktemp and rm
        let tmp = project
            .run_process("xcrun", &["mktemp".into(), "-d".into(), "-t".into(), "ios-assets".into()], None)
            .map_err(|e| match e {
                Error::Denied(_) => Error::Denied("Allow process:xcrun in Settings › Plugins to validate with actool".into()),
                e => e,
            })?;
        let tmp = tmp.stdout.trim().to_owned();
        if tmp.is_empty() {
            return Err(Error::Failed("mktemp gave no folder".into()));
        }
        let args: Vec<String> = [
            "actool", "--compile", &tmp, "--platform", "iphoneos", "--minimum-deployment-target", "15.0",
            "--output-format", "human-readable-text", "--errors", "--warnings", "--notices", catalog,
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        let out = project.run_process("xcrun", &args, None);
        let _ = project.run_process("xcrun", &["rm".into(), "-rf".into(), tmp], None);
        let out = out?;
        let problems = parse_actool(&out.stdout);
        if problems.is_empty() && out.status != Some(0) {
            return Err(Error::Failed(format!("actool: {}", out.stderr.trim())));
        }
        self.publish(catalog, &problems);
        Ok(problems)
    }

    fn publish(&mut self, catalog: &str, problems: &[Problem]) {
        for old in self.published.remove(catalog).unwrap_or_default() {
            let _ = host::publish_diagnostics(&old, &[]);
        }
        let mut by_file: HashMap<String, Vec<Diagnostic>> = HashMap::new();
        for p in problems {
            let file = if p.asset.is_empty() {
                format!("{catalog}/Contents.json")
            } else {
                format!("{catalog}/{}/Contents.json", p.asset)
            };
            let severity = match p.severity {
                "error" => Severity::Error,
                "warning" => Severity::Warning,
                _ => Severity::Info,
            };
            let at = Position { line: 0, character: 0 };
            let mut d = Diagnostic::new(Range { start: at, end: at }, severity, p.message.clone());
            d.source = Some("actool".into());
            by_file.entry(file).or_default().push(d);
        }
        for (file, items) in &by_file {
            let _ = host::publish_diagnostics(file, items);
        }
        self.published.insert(catalog.to_owned(), by_file.into_keys().collect());
    }

    /// Open Asset Catalog…: the catalog the right-clicked item is in, else a pick of the project's.
    fn open(arg: Option<&str>, ctx: &Invocation) -> Result<(), Error> {
        let clicked = arg
            .and_then(|a| serde_json::from_str::<Value>(a).ok())
            .and_then(|v| v["path"].as_str().map(str::to_owned))
            .or_else(|| ctx.selected_paths().into_iter().next());
        if let Some(catalog) = clicked.as_deref().and_then(catalog_of) {
            return host::open_location(&format!("{catalog}/Contents.json"), 0, 0);
        }
        let project = ctx.project().ok_or_else(|| Error::Invalid("Open a project first".into()))?;
        let root = project.root()?;
        let found = catalogs(&project);
        let catalog = match found.len() {
            0 => return Err(Error::Invalid("No asset catalog (.xcassets) in this project".into())),
            1 => found[0].clone(),
            _ => {
                let items: Vec<PickItem> = found
                    .iter()
                    .map(|c| PickItem::new(c, c.strip_prefix(&format!("{root}/")).unwrap_or(c)))
                    .collect();
                let Some(key) = host::pick("Open Asset Catalog", &items)? else { return Ok(()) };
                key
            }
        };
        host::open_location(&format!("{catalog}/Contents.json"), 0, 0)
    }

    fn on_message(&mut self, m: &Value, ctx: &Invocation) -> Result<(), Error> {
        let doc = &m["doc"];
        let catalog = m["catalog"].as_str().unwrap_or_default();
        match m["op"].as_str().unwrap_or_default() {
            "load" => Self::load(doc, ctx)?,
            "images" => Self::images(doc, catalog, m["files"].as_array().map_or(&[][..], Vec::as_slice), ctx)?,
            "validate" => {
                let problems = self.validate(catalog, ctx)?;
                let list: Vec<Value> =
                    problems.iter().map(|p| json!({ "asset": p.asset, "severity": p.severity, "message": p.message })).collect();
                post(json!({ "op": "problems", "doc": doc, "problems": list }));
            }
            "open" => {
                let file = m["file"].as_str().unwrap_or_default();
                if catalog_of(file).is_none() || file.split('/').any(|c| c == "..") {
                    return Err(Error::Invalid(format!("{file} isn't in an asset catalog")));
                }
                host::open_location(file, 0, 0)?;
            }
            _ => {}
        }
        Ok(())
    }
}

impl Plugin for Assets {
    /// Shows the Asset Catalogs tool window when an open project has a catalog.
    fn activate(&mut self, _ctx: &Context) -> Result<(), Error> {
        let any = host::projects().unwrap_or_default().iter().any(|p| !catalogs(p).is_empty());
        // ponytail: one flag for every window; per-window would need the file-opened event
        if any {
            host::set_context("catalogs", true)?;
        }
        Ok(())
    }

    fn run_command(&mut self, id: &str, ctx: &Invocation, arg: Option<&str>) -> Result<Option<String>, Error> {
        match id {
            "open" => Self::open(arg, ctx).map(|_| None),
            "validate" => {
                let project = ctx.project().ok_or_else(|| Error::Invalid("Open a project first".into()))?;
                let found = catalogs(&project);
                if found.is_empty() {
                    return Err(Error::Invalid("No asset catalog (.xcassets) in this project".into()));
                }
                let (mut errors, mut warnings) = (0, 0);
                for c in &found {
                    for p in self.validate(c, ctx)? {
                        match p.severity {
                            "error" => errors += 1,
                            "warning" => warnings += 1,
                            _ => {}
                        }
                    }
                }
                let body = format!("{} catalog(s): {errors} error(s), {warnings} warning(s) — see Problems", found.len());
                host::notify(NotificationLevel::Info, "Asset catalogs validated", &body);
                Ok(None)
            }
            _ => Err(Error::NotFound(id.into())),
        }
    }
}

impl Views for Assets {
    fn render(&mut self, view: &str, _viewport: Option<Viewport>, ctx: &Invocation) -> Result<View, Error> {
        if view == EDITOR {
            // A web editor: the page draws everything.
            return Ok(View::message(""));
        }
        let Some(project) = ctx.project() else { return Ok(View::message("Open a project")) };
        let root = project.root()?;
        let found = catalogs(&project);
        if found.is_empty() {
            return Ok(View::message("No asset catalog (.xcassets) in this project"));
        }
        let items = found
            .iter()
            .map(|c| {
                let rel = c.strip_prefix(&format!("{root}/")).unwrap_or(c);
                let (dir, name) = rel.rsplit_once('/').unwrap_or(("", rel));
                ListItem::new(c, name).icon("folder").detail(dir)
            })
            .collect();
        Ok(View::new(Body::List(items))
            .button(Button::new("refresh", "Refresh").icon("refresh"))
            .button(Button::new("validate", "Validate All").icon("check"))
            .status("Double-click a catalog to open it"))
    }

    fn handle(&mut self, view: &str, event: ViewEvent, ctx: &Invocation) -> Result<(), Error> {
        match (view, event) {
            (EDITOR, ViewEvent::Message(text)) => {
                let Ok(m) = serde_json::from_str::<Value>(&text) else { return Ok(()) };
                if let Err(e) = self.on_message(&m, ctx) {
                    post(json!({ "op": "error", "doc": m["doc"], "message": e.to_string() }));
                }
            }
            (LIST, ViewEvent::Activate(key)) => host::open_location(&format!("{key}/Contents.json"), 0, 0)?,
            (LIST, ViewEvent::Button(b)) if b == "refresh" => host::refresh_view(LIST),
            (LIST, ViewEvent::Button(b)) if b == "validate" => {
                self.run_command("validate", ctx, None)?;
            }
            _ => {}
        }
        Ok(())
    }
}

register_plugin!(Assets, views);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_of_paths() {
        assert_eq!(catalog_of("/p/App/Assets.xcassets/Logo.imageset/Contents.json"), Some("/p/App/Assets.xcassets"));
        assert_eq!(catalog_of("/p/App/Assets.xcassets/Contents.json"), Some("/p/App/Assets.xcassets"));
        assert_eq!(catalog_of("/p/App/Assets.xcassets"), Some("/p/App/Assets.xcassets"));
        assert_eq!(catalog_of("/p/App/Info.plist"), None);
        assert_eq!(catalog_of("/p/Foo.xcassetsX/Contents.json"), None);
    }

    #[test]
    fn glob_escapes() {
        assert_eq!(glob_under("App/My [Old] Assets.xcassets"), "App/My \\[Old\\] Assets.xcassets/**");
    }

    #[test]
    fn base64_matches_rfc4648() {
        for (raw, want) in [("", ""), ("f", "Zg=="), ("fo", "Zm8="), ("foo", "Zm9v"), ("foobar", "Zm9vYmFy")] {
            assert_eq!(base64(raw.as_bytes()), want);
        }
    }

    /// Real output of `xcrun actool` (Xcode 27) on tests/fixtures/Sample.xcassets, home path replaced by /X.
    #[test]
    fn actool_problems() {
        let got = parse_actool(include_str!("../tests/fixtures/actool-output.txt"));
        let short: Vec<(&str, &str)> = got.iter().map(|p| (p.asset.as_str(), p.severity)).collect();
        assert_eq!(
            short,
            [
                ("", "error"),
                ("custom.heart.symbolset", "error"),
                ("Icons/Star.imageset", "warning"),
                ("Logo.imageset", "warning"),
                ("OldIcon.appiconset", "warning"),
            ]
        );
        assert_eq!(got[2].message, "The file \"missing@2x.png\" for the image set \"Star\" does not exist.");
        assert_eq!(got[4].message, "OldIcon.appiconset/icon-wrong.png is 100x100 but should be 180x180.");
    }

    #[test]
    fn actool_ignores_results_and_noise() {
        let text = "2026-12-02 AssetCatalogAgent[1:2] Symbol image file '(null)' must have a glyph\n\
            /* com.apple.actool.compilation-results */\n/X/out/Assets.car\n\
            /* com.apple.actool.notices */\n/X/A.xcassets:./B.colorset/[universal]: note: hello: world\n";
        assert_eq!(
            parse_actool(text),
            [Problem { asset: "B.colorset".into(), severity: "note", message: "hello: world".into() }]
        );
    }
}
