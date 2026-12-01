# OpenIDEA iOS Asset Catalogs

English · [简体中文](https://github.com/wildcatDownstairs/openidea-ios-assets/blob/main/README.zh-CN.md)

**Where to find it** (any of these):

- Open (double-click) any `Contents.json` inside an `.xcassets` folder in the Project view: the catalog's own
  `Contents.json` opens the whole catalog, a set's (`Logo.imageset/Contents.json`) opens it with that set selected
- Right-click in the Project view › _iOS Assets: Open Asset Catalog…_ (on an `.xcassets` folder or anything inside one
  it opens that catalog; elsewhere it lists the project's catalogs)
- _Tools › iOS Assets: Open Asset Catalog…_, or the same command in Find Action / Search Everywhere
- The **Asset Catalogs** tool window on the left, shown once a project with an `.xcassets` folder is open and a Swift
  or Objective-C file has been opened

Shows Xcode asset catalogs (`.xcassets`) in [OpenIDEA](https://github.com/l0ng-ai/openidea):

- **Image sets**: a grid of thumbnails, light and dark side by side; the details list every image with its
  appearance (Any, Dark, High Contrast…), idiom and scale (1x/2x/3x)
- **Color sets**: swatches with their values — color space (sRGB, Display P3, gray…), the components as written in
  `Contents.json`, `#RRGGBB` and alpha, for each appearance; system color references by name
- **App Icon sets**: every slot with its expected pixel size; empty slots, files that don't exist and images of the
  wrong size are flagged (an empty Dark or Tinted slot of a single-size icon is optional and only noted)
- **Data sets, symbol sets** and other set types are listed by name with their files
- Files in a set's folder that `Contents.json` doesn't mention, and `Contents.json` files that aren't valid JSON
- Selecting an asset shows its files, `properties` and its whole `Contents.json`
- **Validate** (in the editor, on open, and _Tools › iOS Assets: Validate Asset Catalogs_ for all catalogs of the
  project) runs `xcrun actool` on the catalog into a throwaway folder. Its errors and warnings go to the
  **Problems** view, each on the `Contents.json` of the asset it is about (the catalog's own for catalog-wide
  ones), and to the list under the grid, where clicking one selects the asset.

**Read-only for now.** Editing — dragging images into slots, editing colors, adding, renaming and deleting assets —
is planned for v0.2. Until then, _Open as Text_ in the tab menu edits a `Contents.json` as text.

It is a web page (a custom editor, `[[contributes.customEditors]]` with `web`) plus a small WebAssembly component
that reads the catalog and runs `actool`, so it needs an OpenIDEA with plugin API 1.16 or later. Validation needs
macOS with Xcode. Capabilities:

| Capability                | Risk | Why                                                                                   |
| ------------------------- | ---- | ------------------------------------------------------------------------------------- |
| `project.read` (required) | low  | list the catalog's files, read `Contents.json` and images, publish problems           |
| `process:xcrun` (optional)| high | `actool` for Validate, and `mktemp` / `rm` (through `xcrun`) for its throwaway folder |

`process:xcrun` is optional and off until you allow it: the first Validate (it also runs when a catalog opens) says
_Allow process:xcrun in Settings › Plugins to validate with actool_. Turn it on in Settings › Plugins › iOS Asset
Catalogs, then press Validate. Without it the catalog still shows. It has no network access.

![An asset catalog made for the tests: image sets with light and dark images, color sets, App Icons, actool warnings](https://raw.githubusercontent.com/wildcatDownstairs/openidea-ios-assets/main/docs/screenshot.png)

## Install

Search for iOS Asset Catalogs in Settings › Plugins › Available; or download the `.oiplugin` from
[Releases](https://github.com/wildcatDownstairs/openidea-ios-assets/releases) and install it with
_Install Plugin from Package File…_.

## Limits

What the plugin API doesn't offer yet, and what the plugin does instead:

1. **Custom editors open on files, not folders**: `customEditors` patterns match file names, and the Project view
   never asks editors to open a directory. Double-clicking the `.xcassets` folder expands it as usual, so the editor
   opens on `Contents.json` — and therefore on **every** file named `Contents.json`; one outside an `.xcassets`
   folder shows a note pointing to _Open as Text_.
2. **Menu `when` clauses can't test the right-clicked item** (only `==` / `!=` on context keys, no name or extension
   key): the right-click entry shows on every Project view item; off a catalog it opens the project's catalog (or
   lists them).
3. **No "this is an Xcode project" context key**: the plugin sets its own key when it starts (on opening a Swift or
   Objective-C file) if an open project has a catalog, and that key applies to all windows.

Other limits:

- Validation runs with `--platform iphoneos --minimum-deployment-target 15.0`; catalogs for other platforms get
  iOS's rules.
- Color swatches of `gray-gamma-22` and extended-range color spaces are drawn as sRGB (values are shown as written).
- Images over 4 MB and catalogs over 20000 files are shown partly.

## Layout

```
plugin.toml          manifest
icon.svg             plugin icon (icon_dark.svg for dark themes)
icons/               tool window icon
src/lib.rs           component: listing and reading the catalog, actool and its output, Problems (Rust → wasm32-wasip2)
web-src/             page source (TypeScript + Vite)
  main.ts            drawing and messages to the component
  catalog.ts         parsing Contents.json: sets, slots, appearances, colors, App Icon sizes
tests/
  catalog.test.ts    tests for catalog.ts against the fixture catalog
  fixtures/          Sample.xcassets (a throwaway catalog made for the tests) and actool's real output on it
web/, dist/          build output, what the package ships (not committed; run yarn build before packing)
docs/                README screenshot (not in the package)
```

## Build

Needs Node 24 (the tests run TypeScript directly), Yarn 4 and Rust with the `wasm32-wasip2` target.

```bash
yarn install
```

```bash
yarn build    # type check, page to web/, component to dist/plugin.wasm
```

```bash
yarn test     # page and component tests
```

## Debugging in the IDE

1. `yarn build`
2. Check and link it with an `openidea-plugin` that supports API 1.16 (shipped with OpenIDEA releases, or
   `cargo run -p ide-host --bin openidea-plugin --` in the OpenIDEA repository):

   ```bash
   openidea-plugin check .
   ```

   ```bash
   openidea-plugin link .
   ```

   `link` writes to the plugin directory of the released IDE by default; to link to the development build
   started by `pnpm dev:app` only, set `OPENIDEA_PLUGINS_DIR=<dev data directory>/plugins`.
3. Open an iOS project and a `Contents.json` in its `.xcassets` folder.
4. After changing the code, `yarn build`, then _Reload_ in Settings › Plugins and reopen the catalog.

## Release

```bash
yarn build
```

```bash
openidea-plugin pack . --key <publisher private key> --publisher wildcatdownstairs
```

Attach the resulting `wildcatdownstairs.ios-assets-<version>.oiplugin` to a GitHub Release, then open a PR to
[openidea-plugins](https://github.com/l0ng-ai/openidea-plugins) that updates `[[versions]]`.

## Implementation notes

- The catalog format is Apple's public _Asset Catalog Format Reference_: folders, each with a `Contents.json`.
  A folder with an extension (`.imageset`, `.colorset`, `.appiconset`, …) is an asset; one without (or a
  `.spriteatlas`) is a group. Folders inside an asset (the layers of an `.imagestack`) belong to it.
- The component lists the catalog with the project's file search, sends the page every `Contents.json` and the
  file names, then the images it asks for as `data:` URLs (the page's frame has no file access).
- `actool --output-format human-readable-text --errors --warnings --notices` prints one problem per line,
  `<catalog>:./<asset folder>/[<slot>]: warning: <message>`, under `/* com.apple.actool.*warnings */` headers,
  sometimes several times; the component keeps one of each.
- The fixture catalog in `tests/fixtures` is generated for the tests (solid-color PNGs): an image set with 1x/2x/3x
  and dark images plus a stray file, an image set naming a file that doesn't exist, sRGB / Display P3 / gray color
  sets, a single-size App Icon with empty dark and tinted slots, an old multi-size App Icon with empty slots and a
  wrongly sized image, a data set and a symbol set.

## Contact

Questions, bugs and suggestions: [GitHub Issues](https://github.com/wildcatDownstairs/openidea-ios-assets/issues).

## License

[MIT](LICENSE)
