# locus-example-capabilities

**Language:** English | [简体中文](README.zh-CN.md)

Official example capability packages (`.locus`) for Locus. Each capability has its own source directory and builds into a deterministic package that you can import into Locus. See [Locus Product](https://github.com/boccchi2993/locus-product/blob/main/README.md), the [agent reading guide](https://github.com/boccchi2993/locus-product/blob/main/docs/AGENT-READING-GUIDE.md), and [D11](https://github.com/boccchi2993/locus-product/blob/main/docs/DECISIONS.md).

## Capabilities

- **deepseek-web** — Search the web and fetch page content with the DeepSeek Search / Fetch API. Requires a DeepSeek API key.
- **charts** — Turn tables and numbers into clean SVG line, bar, pie, and scatter charts using the Python standard library.
- **capability-authoring** — Give Locus a plain-language request to design, test, and build a new `.locus` capability. Includes the `locus_capability_sdk` plugin. Release 1.1.2 bundles SDK 1.3.0.
- **word-docx** — Generate Word documents with headings, lists, and tables using python-docx.
- **excel-openpyxl** — Generate Excel workbooks with values, formulas, and filters using openpyxl.
- **pdf-tools** — Extract PDF text and mark page numbers using pypdf.

The [official catalog](catalog.json) is a JSON array for clients. Each entry gives the public GitHub Release asset URL and its SHA-256. To publish a version, upload the matching CI-built asset to the `<id>@<version>` Release. Verify that the asset downloads anonymously and through Locus, and that its hash matches the CI build, before updating the catalog.

Applications can read the catalog cross-origin using GitHub Raw. GitHub Release asset redirects can prevent browsers from reading downloads directly across origins. Locus uses its same-origin `/fetch?url=` route and checks the asset SHA-256, without sending model or GitHub credentials. Other applications that read Release assets need a download service that permits their origin.

## Build and verify

Use Node 24. Running `npm run check` and `npm run verify-vendor` also requires CPython 3.12 or newer on PATH to rebuild the SDK wheel. CI provisions both.

```sh
npm ci
npm test
npm run build
npm run check
npm run verify-vendor
```

`npm run build` writes `dist/<id>-<version>.locus` for each capability; `npm run build -- <id> ...` selects named capabilities. `npm run check` checks package inspection, determinism, skill specifications, and vendor data. `npm run verify-vendor` checks vendor consistency and provenance online. With no capabilities, build and check report “no capabilities” and exit successfully; vendor verification still runs. See [AGENTS.md](AGENTS.md) for the layout, including `locus.json` (not included inside packages). Create tags and releases only with the repository owner's explicit approval.

## SDK: `locus_capability_sdk`

The [Python 3.12 standard-library SDK](packages/locus_capability_sdk/README.md) validates projects (`validate`), builds deterministic wheels (`build_wheel`) and `.locus` archives (`build`), and inspects package summaries (`inspect`). Its offline D14 tools are `wheel_info`, `verify_wheel` (using local PyPI JSON or Pyodide lock metadata), `plugin_from_wheel` (generates a deterministic descriptor), and `test_site` (checks imports before packaging in an unmounted test directory).

Use `python -m locus_capability_sdk` in ordinary CPython with `validate`, `build`, `build-wheel`, `inspect`, `wheel-info`, `verify-wheel`, or `plugin-from-wheel`. In browser Pyodide, import the SDK and call its functions directly; the `python -m` examples are for CPython.

CI tests XC1–XC8 compare the SDK with the JavaScript build pipeline (including the pinned Product commit). The SDK's own [vendored wheel](vendor/README.md) has `source: "local"` and is rebuilt byte-for-byte. Since 2026-10-28, by the owner's decision in Product PR #45, new `.locus` builds are store-only ZIPs and byte-identical across Node, the browser, and CPython. The deflate-compressed `deepseek-web@1.0.0` Release asset from 2026-10-23 differs in archive bytes, not contents or manifest digest. Product imports both formats; there is no need to republish the old artifact.

## Third-party wheels (D13)

Under [D13](https://github.com/boccchi2993/locus-product/blob/main/docs/DECISIONS.md), third-party wheels are kept centrally, not duplicated per capability. `vendor/wheels/` holds each committed wheel once. `vendor/wheels.json` records `id`, `dist`, `version`, `filename`, `sha256`, `source`, `license`, `imports`, `displayName`, and `description`. The wheel is the source of truth: derive ID from normalized METADATA Name, version from METADATA Version, display name from METADATA Name, description from trimmed METADATA Summary (or `<Name> <Version>`), and top-level imports from RECORD. A `"local"` entry supplies its source `path` for a byte-for-byte rebuild, not external verification. The [vendor guide](vendor/README.md) records the source and fingerprint of `vendor/pyodide-lock-0.26.4.json`, used for entries with `source: "pyodide-lock"`.

A distribution's plugin uses `py-<normalized-name>` (PEP 503: lower case and runs of `-_.` reduced to one dash). List vendor plugin IDs in dependency order in `capability.json` under `plugins`. Do not duplicate their `plugins/<id>/` directories. The builder creates a Python/no-authority plugin descriptor with one wheel and copies that wheel into the in-memory workspace without writing back to source. A capability's own plugin descriptor takes precedence. Outside this vendor catalog, use `plugin_from_wheel` to generate the same canonical descriptor from the same wheel (D14 rule 5).

`npm run check` enforces:

1. **Vendor consistency:** entries and wheels match one-to-one; SHA-256, the Pyodide lock fingerprint, and wheel-derived descriptor fields match.
2. **Provenance:** PyPI provides the hash of a pure-Python wheel; Pyodide-native wheels match the official 0.26.4 lock's filename and hash; local wheels must rebuild byte-for-byte. PyPI verification requires network access.
3. **Platform:** pure-Python `*-none-any` wheels or `cp312` / `pyodide_2024_0_wasm32` wheels.
4. **No shadowing preinstalled packages:** do not bundle micropip, numpy, packaging, pandas, python-dateutil, pytz, or six.
5. **Dependency order:** each applicable `Requires-Dist` with no extra condition must already be preinstalled or provided by an earlier plugin (Python 3.12, `sys_platform=emscripten`).
6. **Size (D14):** a wheel larger than 16 MiB (16,777,216 bytes) is rejected as `wheel-too-large`, because the Python runtime cannot see a larger file for browser-side authoring.

To add a wheel, put it in `vendor/wheels/`, register its metadata derived from its bytes, and add a source note to the [vendor guide](vendor/README.md). For a Pyodide-native wheel use `"pyodide-lock"` and check its hash against the lock. Then run `npm run verify-vendor` and `npm test`. Platform tags and the preinstalled list are currently maintained in `scripts/wheel-util.mjs`; see [TODO.md](TODO.md) for replacing them with Runtime exports.
