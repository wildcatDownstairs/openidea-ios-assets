// 资源目录（.xcassets）的解析：Apple 的 Asset Catalog Format Reference。
// 输入是插件发来的文件列表（相对目录）和每个 Contents.json 的文本。

export type Kind = "image" | "color" | "appicon" | "data" | "symbol" | "other";

/** 图片集、App 图标、数据集、符号集里的一项（Contents.json 的 images / data / symbols）。 */
export interface Slot {
  file?: string;
  idiom: string;
  scale?: string;
  size?: string;
  platform?: string;
  subtype?: string;
  appearance: string;
  /** 这一项的问题：空槽、文件不存在。 */
  issue?: string;
  /** 空的深色 / 着色槽：可以不填。 */
  optional?: boolean;
  attrs: Record<string, unknown>;
}

export interface Color {
  idiom: string;
  appearance: string;
  /** `srgb`、`display-p3`…；系统颜色时是 `reference`。 */
  space: string;
  /** 组件的原文：`red 1.000, green 0.400…` 或系统颜色名。 */
  text: string;
  /** CSS 颜色；系统颜色没有。 */
  css?: string;
  /** `#RRGGBB` 和 alpha（0–1），超出 0–1 的分量截断。 */
  hex?: string;
  alpha?: number;
}

export interface Asset {
  /** 相对目录的文件夹，如 `Icons/Star.imageset`。 */
  path: string;
  name: string;
  kind: Kind;
  /** 文件夹扩展名，如 `imageset`。 */
  type: string;
  slots: Slot[];
  colors: Color[];
  /** 文件夹里没写进 Contents.json 的文件。 */
  unassigned: string[];
  json?: Record<string, unknown>;
  error?: string;
}

export interface Catalog {
  /** 有 Contents.json 的分组文件夹（不含目录本身）。 */
  groups: string[];
  assets: Asset[];
}

const KINDS: Record<string, Kind> = {
  imageset: "image",
  colorset: "color",
  appiconset: "appicon",
  dataset: "data",
  symbolset: "symbol",
};

export const dirname = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
export const basename = (p: string) => p.slice(p.lastIndexOf("/") + 1);

/** `Icons`、`Sprites.spriteatlas` 是分组；其他带扩展名的文件夹是资源。 */
export function folderType(folder: string): string | null {
  const name = basename(folder);
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return null;
  const ext = name.slice(dot + 1);
  return ext === "spriteatlas" ? null : ext;
}

/** `[{appearance:"luminosity", value:"dark"}, {appearance:"contrast", value:"high"}]` → `Dark, High Contrast`。 */
export function appearanceOf(entry: Record<string, unknown>): string {
  const list = Array.isArray(entry.appearances) ? (entry.appearances as Record<string, unknown>[]) : [];
  const names = list.map((a) => {
    const v = String(a.value ?? "");
    if (a.appearance === "contrast") return v === "high" ? "High Contrast" : `Contrast ${v}`;
    return v.charAt(0).toUpperCase() + v.slice(1);
  });
  return names.length ? names.join(", ") : "Any";
}

/** 颜色分量：`0xFF`（十六进制 0–255）、`51`（整数 0–255）或 `0.200`（浮点）。 */
export function component(v: unknown): number {
  const s = String(v ?? "0").trim();
  if (/^0x[0-9a-f]+$/i.test(s)) return parseInt(s, 16) / 255;
  if (/^-?\d+$/.test(s)) return parseInt(s, 10) / 255;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const hex2 = (n: number) =>
  Math.round(clamp(n) * 255)
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();
const fixed = (n: number) => +n.toFixed(3);

export function parseColor(entry: Record<string, unknown>): Color {
  const idiom = String(entry.idiom ?? "universal");
  const appearance = appearanceOf(entry);
  const color = (entry.color ?? {}) as Record<string, unknown>;
  if (typeof color.reference === "string") return { idiom, appearance, space: "reference", text: color.reference };
  const space = String(color["color-space"] ?? "srgb");
  const c = (color.components ?? {}) as Record<string, unknown>;
  const alpha = clamp(component(c.alpha ?? "1"));
  let r: number, g: number, b: number;
  if ("white" in c) r = g = b = component(c.white);
  else [r, g, b] = [component(c.red), component(c.green), component(c.blue)];
  const text = Object.entries(c)
    .map(([k, v]) => `${k} ${v}`)
    .join(", ");
  // ponytail: gray-gamma-22 和 extended-* 按 sRGB 画；色块只是近似
  const css =
    space === "display-p3"
      ? `color(display-p3 ${fixed(clamp(r))} ${fixed(clamp(g))} ${fixed(clamp(b))} / ${fixed(alpha)})`
      : `rgba(${Math.round(clamp(r) * 255)}, ${Math.round(clamp(g) * 255)}, ${Math.round(clamp(b) * 255)}, ${fixed(alpha)})`;
  return { idiom, appearance, space, text, css, hex: `#${hex2(r)}${hex2(g)}${hex2(b)}`, alpha: fixed(alpha) };
}

/** App 图标槽应有的像素边长：`60x60` × `2x` = 120；单尺寸图标没有 scale，即 1x。 */
export function expectedPixels(slot: Pick<Slot, "size" | "scale">): number | undefined {
  const m = /^([\d.]+)x([\d.]+)$/.exec(slot.size ?? "");
  if (!m) return undefined;
  return Math.round(parseFloat(m[1]!) * parseFloat(slot.scale ?? "1x"));
}

function parseSlots(kind: Kind, folder: string, list: unknown, files: Set<string>): Slot[] {
  if (!Array.isArray(list)) return [];
  return (list as Record<string, unknown>[]).map((e) => {
    const file = typeof e.filename === "string" ? e.filename : undefined;
    const appearance = appearanceOf(e);
    const slot: Slot = {
      file,
      idiom: String(e.idiom ?? "universal"),
      scale: e.scale as string | undefined,
      size: e.size as string | undefined,
      platform: e.platform as string | undefined,
      subtype: e.subtype as string | undefined,
      appearance,
      attrs: e,
    };
    if (file && !files.has(`${folder}/${file}`)) slot.issue = `${file} doesn't exist`;
    else if (!file && kind === "appicon") {
      // 单尺寸图标的深色、着色可以留空，Xcode 用浅色那张
      slot.optional = appearance !== "Any";
      slot.issue = slot.optional ? "Empty (optional)" : "Empty";
    } else if (!file) slot.issue = "Empty";
    return slot;
  });
}

/** `files`：目录里除 Contents.json 外的文件；`contents`：文件夹（相对目录，根是 ""）→ Contents.json 文本。 */
export function parseCatalog(files: string[], contents: Record<string, string>): Catalog {
  const fileSet = new Set(files);
  const folders = Object.keys(contents)
    .map((p) => (p === "Contents.json" ? "" : p.slice(0, -"/Contents.json".length)))
    .sort();
  const groups: string[] = [];
  const assets: Asset[] = [];
  const isAsset = new Set<string>();
  for (const folder of folders) {
    if (!folder) continue;
    // 资源里面的文件夹（imagestack 的图层）算资源的一部分
    let up = dirname(folder);
    let inside = false;
    for (; up; up = dirname(up)) if (isAsset.has(up)) inside = true;
    if (inside) continue;
    const type = folderType(folder);
    if (!type) {
      groups.push(folder);
      continue;
    }
    isAsset.add(folder);
    const kind = KINDS[type] ?? "other";
    const name = basename(folder).slice(0, -(type.length + 1));
    const asset: Asset = { path: folder, name, kind, type, slots: [], colors: [], unassigned: [] };
    try {
      const json = JSON.parse(contents[`${folder}/Contents.json`]!) as Record<string, unknown>;
      asset.json = json;
      const list = json.images ?? json.data ?? json.symbols;
      asset.slots = parseSlots(kind, folder, list, fileSet);
      if (Array.isArray(json.colors)) asset.colors = (json.colors as Record<string, unknown>[]).map(parseColor);
    } catch (e) {
      asset.error = `Contents.json: ${(e as Error).message}`;
    }
    const named = new Set(asset.slots.map((s) => s.file));
    asset.unassigned = files.filter((f) => dirname(f) === folder && !named.has(basename(f))).map(basename);
    assets.push(asset);
  }
  return { groups, assets };
}

/** 资源卡片上的问题数：文件不存在、App 图标的必填空槽、多余文件、JSON 坏了。图片集的空槽是常态，不算。 */
export function issueCount(a: Asset): number {
  const slots = a.slots.filter((s) => s.issue && !s.optional && (s.file || a.kind === "appicon")).length;
  return slots + a.unassigned.length + (a.error ? 1 : 0);
}
