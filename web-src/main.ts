import { type Asset, type Catalog, type Slot, basename, dirname, expectedPixels, issueCount, parseCatalog } from "./catalog.ts";

/** 页面里 `window.openidea` 中本插件用到的部分。 */
interface OpenIdea {
  document: { onChange(fn: (d: { text: string }) => void): void };
  postMessage(text: string): void;
  onMessage(fn: (text: string) => void): void;
}
const openidea = (window as unknown as { openidea: OpenIdea }).openidea;

interface Problem {
  asset: string;
  severity: string;
  message: string;
}

// 同一个插件的消息会发给所有打开的目录：用 doc 区分
const doc = Math.random().toString(36).slice(2);
let catalogPath = "";
const send = (msg: object) => openidea.postMessage(JSON.stringify({ ...msg, doc, catalog: catalogPath }));

const $ = (id: string) => document.getElementById(id)!;
const grid = $("grid");
const detail = $("detail");
const status = $("status");
const filter = $("filter") as HTMLInputElement;

let catalog: Catalog = { groups: [], assets: [] };
let selected = "";
/** 相对目录的图片文件 → data URL 或错误。 */
const images = new Map<string, { url?: string; error?: string }>();
/** 加载完的图片的像素尺寸。 */
const sizes = new Map<string, [number, number]>();
let problems: Problem[] | undefined;
let validating = false;
let validateError = "";
let frame = 0;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string | undefined)[]
): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children.filter((c): c is Node | string => c !== undefined));
  return e;
}

const KIND_LABEL: Record<Asset["kind"], string> = {
  image: "Image Set",
  color: "Color Set",
  appicon: "App Icon",
  data: "Data Set",
  symbol: "Symbol Set",
  other: "",
};

function thumb(file: string, cls = "img"): HTMLElement {
  const img = images.get(file);
  if (img?.url) {
    const i = el("img", { className: cls, src: img.url, alt: basename(file) });
    i.addEventListener("load", () => {
      if (sizes.has(file)) return;
      sizes.set(file, [i.naturalWidth, i.naturalHeight]);
      // App 图标的尺寸检查要等图片加载完
      if (selected === dirname(file)) renderDetail();
    });
    return i;
  }
  return el("div", { className: `${cls} placeholder`, title: img?.error ?? "" }, img?.error ? "!" : "");
}

function swatch(css: string | undefined, className: string, text = ""): HTMLElement {
  const s = el("div", { className, title: text }, text);
  s.style.background = css ?? "transparent";
  return s;
}

function problemsOf(a: Asset): Problem[] {
  return (problems ?? []).filter((p) => p.asset === a.path);
}

function preview(a: Asset): HTMLElement {
  const box = el("div", { className: "preview" });
  if (a.kind === "color") {
    const any = a.colors.find((c) => c.appearance === "Any") ?? a.colors[0];
    const dark = a.colors.find((c) => c.appearance === "Dark");
    for (const c of dark && any ? [any, dark] : any ? [any] : []) {
      box.append(swatch(c.css, "swatch", c.css ? "" : c.text));
    }
  } else if (a.kind === "image" || a.kind === "appicon") {
    // 最高倍率的浅色图做缩略图，有深色就并排
    const pick = (dark: boolean) =>
      a.slots
        .filter((s) => s.file && !s.issue && (s.appearance === "Dark") === dark)
        .sort((x, y) => parseFloat(y.scale ?? "1") - parseFloat(x.scale ?? "1"))[0];
    for (const s of [pick(false), pick(true)]) {
      if (s) box.append(el("div", { className: s.appearance === "Dark" ? "cell dark" : "cell" }, thumb(`${a.path}/${s.file}`)));
    }
  }
  if (!box.childElementCount) box.append(el("div", { className: "type" }, `.${a.type}`));
  return box;
}

function tile(a: Asset): HTMLElement {
  // actool 也报多余文件和不存在的文件：issueCount 已经算过，不重复计
  const extra = problemsOf(a).filter((p) => p.severity !== "note" && !/unassigned child|does not exist/.test(p.message));
  const issues = issueCount(a) + extra.length;
  const t = el(
    "button",
    { className: `tile${a.path === selected ? " selected" : ""}`, title: a.path },
    preview(a),
    el("div", { className: "name" }, a.name),
    el("div", { className: "kind" }, KIND_LABEL[a.kind] || `.${a.type}`),
    issues ? el("div", { className: "badge" }, String(issues)) : undefined,
  );
  t.addEventListener("click", () => select(a.path));
  return t;
}

function renderGrid() {
  const q = filter.value.trim().toLowerCase();
  const shown = catalog.assets.filter((a) => !q || a.path.toLowerCase().includes(q));
  const byGroup = new Map<string, Asset[]>();
  for (const a of shown) byGroup.set(dirname(a.path), [...(byGroup.get(dirname(a.path)) ?? []), a]);
  const out: HTMLElement[] = [];
  for (const [group, list] of [...byGroup].sort(([x], [y]) => x.localeCompare(y))) {
    if (group) out.push(el("h3", {}, group));
    out.push(el("div", { className: "tiles" }, ...list.map(tile)));
  }
  if (!shown.length) out.push(el("div", { className: "empty" }, q ? "Nothing matches" : "No assets in this catalog"));
  out.push(problemsPanel());
  grid.replaceChildren(...out);
}

function problemsPanel(): HTMLElement {
  const head = el("h3", {}, "actool");
  if (validating) return el("section", {}, head, el("div", { className: "muted" }, "Validating…"));
  if (validateError) return el("section", {}, head, el("div", { className: "error" }, validateError));
  if (!problems) return el("section", {}, head, el("div", { className: "muted" }, "Not validated yet"));
  if (!problems.length) return el("section", {}, head, el("div", { className: "ok" }, "No errors or warnings"));
  return el(
    "section",
    {},
    head,
    ...problems.map((p) => {
      const row = el(
        "button",
        { className: `problem ${p.severity}` },
        el("span", { className: "sev" }, p.severity),
        el("span", { className: "where" }, p.asset || basename(catalogPath)),
        el("span", {}, p.message),
      );
      row.addEventListener("click", () => p.asset && select(p.asset));
      return row;
    }),
  );
}

function slotRow(a: Asset, s: Slot): HTMLElement {
  const file = s.file ? `${a.path}/${s.file}` : "";
  let issue = s.issue;
  const want = a.kind === "appicon" ? expectedPixels(s) : undefined;
  const got = file ? sizes.get(file) : undefined;
  if (!issue && want && got && (got[0] !== want || got[1] !== want)) issue = `${got[0]}×${got[1]}, should be ${want}×${want}`;
  const where = [s.idiom, s.platform, s.subtype, s.size, s.scale].filter(Boolean).join(" · ");
  return el(
    "div",
    { className: "slot" },
    el("div", { className: s.appearance.startsWith("Dark") ? "cell dark" : "cell" }, file && !s.issue ? thumb(file) : el("div", { className: "img placeholder" })),
    el(
      "div",
      { className: "slot-info" },
      el("div", {}, el("b", {}, s.appearance), ` ${where}`),
      el("div", { className: "muted" }, s.file ?? "—", got ? ` (${got[0]}×${got[1]})` : ""),
      issue ? el("div", { className: s.optional ? "muted" : "warn" }, issue) : undefined,
    ),
  );
}

function renderDetail() {
  const a = catalog.assets.find((x) => x.path === selected);
  if (!a) {
    detail.replaceChildren(
      el("div", { className: "muted" }, `${catalog.assets.length} assets. Select one to see its files and Contents.json.`),
    );
    return;
  }
  const parts: (HTMLElement | undefined)[] = [
    el("h2", {}, a.name),
    el("div", { className: "muted" }, `${KIND_LABEL[a.kind] || `.${a.type}`} · ${a.path}`),
  ];
  if (a.error) parts.push(el("div", { className: "error" }, a.error));
  for (const p of problemsOf(a)) parts.push(el("div", { className: p.severity === "error" ? "error" : "warn" }, `actool: ${p.message}`));
  if (a.colors.length) {
    parts.push(el("h3", {}, "Colors"));
    for (const c of a.colors)
      parts.push(
        el(
          "div",
          { className: "slot" },
          swatch(c.css, "swatch big"),
          el(
            "div",
            { className: "slot-info" },
            el("div", {}, el("b", {}, c.appearance), ` ${c.idiom} · ${c.space}`),
            c.hex ? el("div", { className: "mono" }, `${c.hex}  alpha ${c.alpha}`) : undefined,
            el("div", { className: "muted mono" }, c.text),
          ),
        ),
      );
  }
  if (a.slots.length) {
    parts.push(el("h3", {}, a.kind === "appicon" ? "Icon slots" : "Files"));
    parts.push(...a.slots.map((s) => slotRow(a, s)));
  }
  if (a.unassigned.length) parts.push(el("h3", {}, "Not in Contents.json"), ...a.unassigned.map((f) => el("div", { className: "warn" }, f)));
  const props = a.json?.properties;
  if (props) parts.push(el("h3", {}, "Properties"), el("pre", {}, JSON.stringify(props, null, 2)));
  const raw = el("details", {}, el("summary", {}, "Contents.json"), el("pre", {}, a.json ? JSON.stringify(a.json, null, 2) : ""));
  parts.push(raw);
  detail.replaceChildren(...parts.filter((p): p is HTMLElement => !!p));
}

function select(path: string) {
  selected = path;
  renderGrid();
  renderDetail();
}

function render() {
  const n = catalog.assets.length;
  status.textContent = `${basename(catalogPath)} — ${n} asset${n === 1 ? "" : "s"}`;
  renderGrid();
  renderDetail();
}

function validate() {
  validating = true;
  validateError = "";
  renderGrid();
  send({ op: "validate" });
}

openidea.onMessage((text) => {
  const m = JSON.parse(text) as Record<string, unknown>;
  if (m.doc !== doc) return;
  switch (m.op) {
    case "none":
      status.textContent = "Not in an asset catalog";
      document.body.classList.add("none");
      grid.replaceChildren(el("div", { className: "empty" }, `${m.path} isn't inside an .xcassets folder: use Open as Text below to edit it.`));
      detail.replaceChildren();
      break;
    case "catalog": {
      document.body.classList.remove("none");
      catalogPath = m.catalog as string;
      catalog = parseCatalog(m.files as string[], m.contents as Record<string, string>);
      if (m.selected && catalog.assets.some((a) => a.path === m.selected)) selected = m.selected as string;
      render();
      const wanted = catalog.assets
        .filter((a) => a.kind === "image" || a.kind === "appicon")
        .flatMap((a) => a.slots.filter((s) => s.file && !s.issue).map((s) => `${a.path}/${s.file}`))
        .filter((f) => !images.has(f));
      if (wanted.length) send({ op: "images", files: wanted });
      if (!problems && !validating) validate();
      break;
    }
    case "image":
      images.set(m.file as string, { url: m.url as string | undefined, error: m.error as string | undefined });
      // 图片一张张到：合并到下一帧再重画
      if (!frame) frame = requestAnimationFrame(() => ((frame = 0), render()));
      break;
    case "problems":
      validating = false;
      problems = m.problems as Problem[];
      render();
      break;
    case "error":
      if (validating) {
        validating = false;
        validateError = String(m.message);
        renderGrid();
      } else status.textContent = String(m.message);
      break;
  }
});

$("reload").addEventListener("click", () => {
  images.clear();
  sizes.clear();
  send({ op: "load" });
});
$("validate").addEventListener("click", validate);
filter.addEventListener("input", renderGrid);
// 别的编辑器改了 Contents.json：重新读整个目录
openidea.document.onChange(() => send({ op: "load" }));
send({ op: "load" });
