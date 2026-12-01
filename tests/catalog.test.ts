// 用 tests/fixtures/Sample.xcassets（自己生成的临时目录）测 Contents.json 的解析。
import { strict as assert } from "node:assert";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { appearanceOf, component, expectedPixels, issueCount, parseCatalog, parseColor } from "../web-src/catalog.ts";

const ROOT = join(import.meta.dirname, "fixtures/Sample.xcassets");

/** 和插件发给页面的一样：文件列表 + 每个 Contents.json 的文本。 */
function load() {
  const files: string[] = [];
  const contents: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name === "Contents.json") contents[relative(ROOT, full)] = readFileSync(full, "utf8");
      else files.push(relative(ROOT, full));
    }
  };
  walk(ROOT);
  return parseCatalog(files, contents);
}

const catalog = load();
const asset = (path: string) => catalog.assets.find((a) => a.path === path)!;

test("finds groups and every set with its kind", () => {
  assert.deepEqual(catalog.groups, ["Icons"]);
  assert.deepEqual(
    catalog.assets.map((a) => [a.path, a.kind, a.name]),
    [
      ["AppIcon.appiconset", "appicon", "AppIcon"],
      ["Brand.colorset", "color", "Brand"],
      ["Config.dataset", "data", "Config"],
      ["Gray.colorset", "color", "Gray"],
      ["Icons/Star.imageset", "image", "Star"],
      ["Logo.imageset", "image", "Logo"],
      ["OldIcon.appiconset", "appicon", "OldIcon"],
      ["custom.heart.symbolset", "symbol", "custom.heart"],
    ],
  );
});

test("image set: scales, appearances, unassigned files", () => {
  const logo = asset("Logo.imageset");
  assert.deepEqual(
    logo.slots.map((s) => [s.file, s.scale, s.appearance]),
    [
      ["logo@1x.png", "1x", "Any"],
      ["logo-dark@1x.png", "1x", "Dark"],
      ["logo@2x.png", "2x", "Any"],
      ["logo-dark@2x.png", "2x", "Dark"],
      ["logo@3x.png", "3x", "Any"],
      ["logo-dark@3x.png", "3x", "Dark"],
    ],
  );
  assert.deepEqual(logo.unassigned, ["stray.png"]);
  assert.equal(issueCount(logo), 1);
});

test("image set: a named file that doesn't exist is an issue, an empty slot isn't", () => {
  const star = asset("Icons/Star.imageset");
  assert.deepEqual(
    star.slots.map((s) => s.issue),
    [undefined, "missing@2x.png doesn't exist", "Empty"],
  );
  assert.equal(issueCount(star), 1);
});

test("colors: sRGB floats, Display P3 hex with dark appearance, gray", () => {
  const [light, dark] = asset("Brand.colorset").colors;
  assert.deepEqual(
    { ...light, text: undefined },
    { idiom: "universal", appearance: "Any", space: "srgb", text: undefined, css: "rgba(255, 102, 51, 1)", hex: "#FF6633", alpha: 1 },
  );
  assert.equal(dark!.appearance, "Dark");
  assert.equal(dark!.space, "display-p3");
  assert.equal(dark!.hex, "#2080FF");
  assert.equal(dark!.css, "color(display-p3 0.125 0.502 1 / 0.8)");
  const [gray] = asset("Gray.colorset").colors;
  assert.equal(gray!.hex, "#808080");
  assert.equal(gray!.text, "alpha 1.000, white 0.500");
});

test("color components: hex, 0–255 integers, floats, system colors", () => {
  assert.equal(component("0xFF"), 1);
  assert.equal(component("51"), 0.2);
  assert.equal(component("0.200"), 0.2);
  assert.equal(component("1.000"), 1);
  const sys = parseColor({ idiom: "universal", color: { platform: "ios", reference: "systemBlueColor" } });
  assert.deepEqual([sys.space, sys.text, sys.css], ["reference", "systemBlueColor", undefined]);
});

test("App Icon: single size with empty dark and tinted slots is complete", () => {
  const icon = asset("AppIcon.appiconset");
  assert.deepEqual(
    icon.slots.map((s) => [s.appearance, s.issue ?? "ok", expectedPixels(s)]),
    [
      ["Any", "ok", 1024],
      ["Dark", "Empty (optional)", 1024],
      ["Tinted", "Empty (optional)", 1024],
    ],
  );
  assert.equal(issueCount(icon), 0);
});

test("App Icon: old multi-size set flags empty slots", () => {
  const icon = asset("OldIcon.appiconset");
  assert.deepEqual(
    icon.slots.map((s) => [s.size, s.scale, expectedPixels(s), s.issue ?? "ok"]),
    [
      ["60x60", "2x", 120, "ok"],
      ["60x60", "3x", 180, "ok"],
      ["40x40", "2x", 80, "Empty"],
      ["1024x1024", "1x", 1024, "Empty"],
    ],
  );
  assert.equal(issueCount(icon), 2);
});

test("data and symbol sets list their files", () => {
  assert.deepEqual(asset("Config.dataset").slots.map((s) => s.file), ["config.json"]);
  assert.equal(asset("Config.dataset").slots[0]!.attrs["universal-type-identifier"], "public.json");
  assert.deepEqual(asset("custom.heart.symbolset").slots.map((s) => s.file), ["custom.heart.svg"]);
});

test("broken Contents.json is reported, not thrown", () => {
  const c = parseCatalog(["X.imageset/a.png"], { "Contents.json": "{}", "X.imageset/Contents.json": "{ nope" });
  assert.match(c.assets[0]!.error!, /^Contents\.json: /);
  assert.deepEqual(c.assets[0]!.unassigned, ["a.png"]);
  assert.equal(issueCount(c.assets[0]!), 2);
});

test("layers inside an image stack belong to the stack; sprite atlases are groups", () => {
  const c = parseCatalog([], {
    "Contents.json": "{}",
    "Sprites.spriteatlas/Contents.json": "{}",
    "Sprites.spriteatlas/Hero.imageset/Contents.json": '{"images":[]}',
    "Poster.imagestack/Contents.json": '{"layers":[]}',
    "Poster.imagestack/Front.imagestacklayer/Contents.json": "{}",
    "Poster.imagestack/Front.imagestacklayer/Content.imageset/Contents.json": '{"images":[]}',
  });
  assert.deepEqual(c.groups, ["Sprites.spriteatlas"]);
  assert.deepEqual(
    c.assets.map((a) => [a.path, a.kind]),
    [
      ["Poster.imagestack", "other"],
      ["Sprites.spriteatlas/Hero.imageset", "image"],
    ],
  );
});

test("appearance names", () => {
  assert.equal(appearanceOf({}), "Any");
  assert.equal(
    appearanceOf({ appearances: [{ appearance: "luminosity", value: "light" }, { appearance: "contrast", value: "high" }] }),
    "Light, High Contrast",
  );
});
