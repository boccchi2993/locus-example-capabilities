// ============================================================
//  vendor — 第三方 wheel 清单（vendor/wheels.json）与 pyodide
//  lock 参照文件的加载、校验（检查 1 一致性、检查 2 来源核验）。
//
//  目录约定见 vendor/README.md 与根 README.md 的“第三方 wheel”一节。
// ============================================================

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

import { normalizeDistName, pluginIdForDist, parseWheelFilename, PLUGIN_ID_RE,
  readWheelMetadata, readWheelRecord, wheelMetadataFields, wheelTopLevelImports } from './wheel-util.mjs';

export const VENDOR_DIR = 'vendor';
export const WHEELS_JSON_NAME = 'wheels.json';
export const WHEELS_DIR_NAME = 'wheels';
export const PYODIDE_LOCK_NAME = 'pyodide-lock-0.26.4.json';
export const PYODIDE_LOCK_URL = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide-lock.json';
export const PYODIDE_VERSION_PINNED = '0.26.4';

const WHEEL_FILENAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.whl$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

export function vendorDir(repoRoot) {
  return path.join(repoRoot, VENDOR_DIR);
}

function sha256Hex(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

// ---------- wheels.json ----------

// 读取并校验 vendor/wheels.json。每项：
//   { id, dist, version, filename, sha256, source, license, imports,
//     displayName, description }
// source 为 "local" 的项（本仓库源码构建的 wheel，如 py-locus-capability-sdk）
// 额外要求字符串字段 path（源码目录，相对仓库根）。
// id 必须等于 py-<normalizeDistName(dist)> 且符合组件 id 规则；
// filename 解析出的 dist / version 必须与字段一致。
export function loadVendorEntries(repoRoot) {
  const file = path.join(vendorDir(repoRoot), WHEELS_JSON_NAME);
  if (!fs.existsSync(file)) {
    throw new Error('缺少 ' + VENDOR_DIR + '/' + WHEELS_JSON_NAME);
  }
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(VENDOR_DIR + '/' + WHEELS_JSON_NAME + ' 不是合法 JSON: ' + e.message);
  }
  if (!Array.isArray(raw)) {
    throw new Error(VENDOR_DIR + '/' + WHEELS_JSON_NAME + ' 顶层必须是数组');
  }
  const errors = [];
  const byId = new Map();
  const byFilename = new Map();
  raw.forEach((entry, i) => {
    const at = WHEELS_JSON_NAME + '[' + i + ']';
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push(at + ' 必须是对象');
      return;
    }
    const before = errors.length;
    for (const field of ['id', 'dist', 'version', 'filename', 'sha256', 'source', 'license', 'displayName', 'description']) {
      if (typeof entry[field] !== 'string' || !entry[field].length) {
        errors.push(at + ' 缺少字符串字段 "' + field + '"');
      }
    }
    if (!Array.isArray(entry.imports) || !entry.imports.length
      || entry.imports.some((s) => typeof s !== 'string' || !s.length)) {
      errors.push(at + ' 的 "imports" 必须是非空字符串数组');
    }
    if (errors.length > before) return; // 该项已不完整，跳过后续校验
    if (entry.source !== 'pypi' && entry.source !== 'pyodide-lock' && entry.source !== 'local') {
      errors.push(at + ' 的 "source" 必须是 "pypi"、"pyodide-lock" 或 "local"，得到 '
        + JSON.stringify(entry.source));
    }
    if (entry.source === 'local'
      && (typeof entry.path !== 'string' || !entry.path.length)) {
      errors.push(at + ' 的 "source" 为 "local" 时必须给出字符串字段 "path"（源码目录）');
    }
    if (!SHA256_RE.test(entry.sha256)) {
      errors.push(at + ' 的 "sha256" 必须是 64 位小写十六进制');
    }
    if (entry.id !== pluginIdForDist(entry.dist)) {
      errors.push(at + ' 的 id 必须是 "' + pluginIdForDist(entry.dist) + '"（py- + PEP 503 规范化包名），得到 ' + JSON.stringify(entry.id));
    }
    if (!PLUGIN_ID_RE.test(entry.id)) {
      errors.push(at + ' 的 id 不符合组件 id 规则（小写字母数字与 ._-）：' + JSON.stringify(entry.id));
    }
    if (!WHEEL_FILENAME_RE.test(entry.filename)) {
      errors.push(at + ' 的 "filename" 必须是 .whl 基本文件名：' + JSON.stringify(entry.filename));
    } else {
      const parsed = parseWheelFilename(entry.filename);
      if (!parsed) {
        errors.push(at + ' 的 "filename" 不是 <dist>-<version>-<py>-<abi>-<platform>.whl 形状');
      } else {
        if (normalizeDistName(parsed.dist) !== normalizeDistName(entry.dist)) {
          errors.push(at + ' 的 filename 发行包（' + parsed.dist + '）与 dist 字段（' + entry.dist + '）不一致');
        }
        if (parsed.version !== entry.version) {
          errors.push(at + ' 的 filename 版本（' + parsed.version + '）与 version 字段（' + entry.version + '）不一致');
        }
      }
    }
    if (byId.has(entry.id)) errors.push(at + ' 的 id 重复：' + entry.id);
    if (byFilename.has(entry.filename)) errors.push(at + ' 的 filename 重复：' + entry.filename);
    byId.set(entry.id, true);
    byFilename.set(entry.filename, true);
  });
  if (errors.length) {
    throw new Error(VENDOR_DIR + '/' + WHEELS_JSON_NAME + ' 校验失败:\n  - ' + errors.join('\n  - '));
  }
  return raw;
}

export function vendorIndexById(entries) {
  return new Map(entries.map((e) => [e.id, e]));
}

export function vendorWheelPath(repoRoot, entry) {
  return path.join(vendorDir(repoRoot), WHEELS_DIR_NAME, entry.filename);
}

export function readVendorWheel(repoRoot, entry) {
  return fs.readFileSync(vendorWheelPath(repoRoot, entry));
}

// 从 vendor 清单项 + wheel 字节生成 plugins/<id>/plugin.json 的内容
// （D13 第 1 条的包 v1 形状：runtime python、authority none、恰好一个
// python-wheel artifact）。build.mjs 在构建时用它把 vendor wheel 材料
// 化进内存工作区。
//
// D14 第 5 条（描述符规范化的单一事实来源）：displayName / description /
// pythonImports 不再读清单，而是从 wheel 字节推导——displayName =
// METADATA Name 原样；description = METADATA Summary 去首尾空白（空则
// "<Name> <Version>"）；pythonImports = RECORD 推导的顶层名。与
// locus_capability_sdk.plugin_from_wheel 用同一规则，逐字节一致（XC7）。
// checkVendorConsistency 强制清单里的这三个字段（以及 id / version）等于
// 推导值，所以 plugin.id / plugin.version 用清单字段与用推导值等价——
// 这里保留清单字段（物化目录名必须与声明 id 一致）。同一个 wheel 因此
// 总是得到同一个 plugin.json。
export function vendorPluginManifest(entry, wheelBytes) {
  const metadataFields = wheelMetadataFields(readWheelMetadata(wheelBytes));
  let description = (metadataFields.summary || '').trim();
  if (!description.length) {
    description = metadataFields.name + ' ' + metadataFields.version;
  }
  return {
    schemaVersion: 1,
    plugin: {
      id: entry.id,
      version: entry.version,
      displayName: metadataFields.name,
      description,
      runtime: 'python',
      authority: 'none',
      provides: { pythonImports: wheelTopLevelImports(readWheelRecord(wheelBytes)) },
    },
    artifacts: [{ path: 'artifacts/' + entry.filename, format: 'python-wheel' }],
  };
}

// 描述符推导值 vs 清单字段的一致性（checkVendorConsistency 的组成部分，
// D14 第 5 条：清单里的 displayName / description / imports 以及 id /
// version 必须等于从 wheel 字节推导的结果——wheel 字节是唯一事实来源，
// 清单字段是可读记录）。返回错误信息数组。
export function checkVendorDescriptorDerivation(repoRoot, entry) {
  const errors = [];
  let derived;
  try {
    const bytes = readVendorWheel(repoRoot, entry);
    const metadataFields = wheelMetadataFields(readWheelMetadata(bytes));
    const imports = wheelTopLevelImports(readWheelRecord(bytes));
    let description = (metadataFields.summary || '').trim();
    if (!description.length) description = metadataFields.name + ' ' + metadataFields.version;
    derived = {
      id: pluginIdForDist(metadataFields.name),
      version: metadataFields.version,
      displayName: metadataFields.name,
      description,
      imports,
    };
  } catch (e) {
    return [entry.id + '（' + entry.filename + '）的描述符推导失败: '
      + (e && e.message ? e.message : String(e))];
  }
  const jsonOf = (v) => JSON.stringify(v);
  if (entry.id !== derived.id) {
    errors.push(entry.id + ' 的 id 与 wheel METADATA 推导值不一致: 清单 ' + jsonOf(entry.id)
      + '，推导 ' + jsonOf(derived.id) + '（py- + PEP 503 规范化的 METADATA Name）');
  }
  if (entry.version !== derived.version) {
    errors.push(entry.id + ' 的 version 与 wheel METADATA 推导值不一致: 清单 '
      + jsonOf(entry.version) + '，推导 ' + jsonOf(derived.version));
  }
  if (entry.displayName !== derived.displayName) {
    errors.push(entry.id + ' 的 displayName 与 wheel METADATA 推导值不一致: 清单 '
      + jsonOf(entry.displayName) + '，推导 ' + jsonOf(derived.displayName));
  }
  if (entry.description !== derived.description) {
    errors.push(entry.id + ' 的 description 与 wheel METADATA 推导值不一致: 清单 '
      + jsonOf(entry.description) + '，推导 ' + jsonOf(derived.description));
  }
  if (jsonOf(entry.imports) !== jsonOf(derived.imports)) {
    errors.push(entry.id + ' 的 imports 与 wheel RECORD 推导值不一致: 清单 '
      + jsonOf(entry.imports) + '，推导 ' + jsonOf(derived.imports));
  }
  return errors;
}

// ---------- pyodide lock 与 README 记录 ----------

// vendor/README.md 里记录的 pyodide-lock sha256（格式：`sha256:` 反引号
// 包裹的 64 位十六进制）。没有或有多条记录都算错。
export function recordedLockSha256(repoRoot) {
  const readmePath = path.join(vendorDir(repoRoot), 'README.md');
  if (!fs.existsSync(readmePath)) {
    throw new Error('缺少 ' + VENDOR_DIR + '/README.md');
  }
  const text = fs.readFileSync(readmePath, 'utf8');
  const matches = [...text.matchAll(/sha256:\s*`?([0-9a-f]{64})`?/g)];
  if (!matches.length) {
    throw new Error(VENDOR_DIR + '/README.md 里没有记录 pyodide-lock 的 sha256（需要一行 "sha256: `<64位十六进制>`"）');
  }
  const values = new Set(matches.map((m) => m[1]));
  if (values.size > 1) {
    throw new Error(VENDOR_DIR + '/README.md 里记录了多个不同的 sha256: ' + [...values].join(', '));
  }
  return [...values][0];
}

export function loadPyodideLock(repoRoot) {
  const file = path.join(vendorDir(repoRoot), PYODIDE_LOCK_NAME);
  if (!fs.existsSync(file)) {
    throw new Error('缺少 ' + VENDOR_DIR + '/' + PYODIDE_LOCK_NAME);
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// ---------- 检查 1：vendor 一致性 ----------

// wheels.json 每项的 wheel 文件存在且 sha256 一致；vendor/wheels/ 里没有
// 多余或缺失的文件；pyodide-lock 文件的 sha256 与 vendor/README.md 记录
// 一致。返回错误信息数组（空数组 = 通过）。
export function checkVendorConsistency(repoRoot) {
  const errors = [];
  const wheelsDir = path.join(vendorDir(repoRoot), WHEELS_DIR_NAME);
  let entries;
  try {
    entries = loadVendorEntries(repoRoot);
  } catch (e) {
    return [e.message];
  }

  const onDisk = fs.existsSync(wheelsDir)
    ? fs.readdirSync(wheelsDir).filter((f) => f !== '.' && f !== '..')
    : null;
  if (!onDisk) {
    errors.push('缺少目录 ' + VENDOR_DIR + '/' + WHEELS_DIR_NAME + '/');
  } else {
    const expected = new Set(entries.map((e) => e.filename));
    for (const f of onDisk.sort()) {
      if (!expected.has(f)) errors.push(VENDOR_DIR + '/' + WHEELS_DIR_NAME + '/ 有清单之外的文件: ' + f);
    }
    for (const e of entries) {
      if (!onDisk.includes(e.filename)) {
        errors.push(VENDOR_DIR + '/' + WHEELS_DIR_NAME + '/ 缺少清单里的文件: ' + e.filename);
      }
    }
  }

  for (const entry of entries) {
    const file = vendorWheelPath(repoRoot, entry);
    if (!fs.existsSync(file)) continue; // 缺失已在上面的目录比对里报过
    const actual = sha256Hex(fs.readFileSync(file));
    if (actual !== entry.sha256) {
      errors.push(entry.id + '（' + entry.filename + '）sha256 不一致: 清单记录 ' + entry.sha256 + '，实际 ' + actual);
    }
    // D14 第 5 条：描述符字段必须等于从 wheel 字节推导的结果（wheel
    // 字节是唯一事实来源，清单字段是可读记录）。
    for (const v of checkVendorDescriptorDerivation(repoRoot, entry)) {
      errors.push(v);
    }
  }

  let lockActual = null;
  try {
    const lockBytes = fs.readFileSync(path.join(vendorDir(repoRoot), PYODIDE_LOCK_NAME));
    lockActual = sha256Hex(lockBytes);
  } catch (e) {
    errors.push('读取 ' + VENDOR_DIR + '/' + PYODIDE_LOCK_NAME + ' 失败: ' + e.message);
  }
  let recorded = null;
  try {
    recorded = recordedLockSha256(repoRoot);
  } catch (e) {
    errors.push(e.message);
  }
  if (lockActual && recorded && lockActual !== recorded) {
    errors.push(VENDOR_DIR + '/' + PYODIDE_LOCK_NAME + ' 的 sha256 与 ' + VENDOR_DIR + '/README.md 记录不一致: 记录 '
      + recorded + '，实际 ' + lockActual + '（文件被更换过？请更新 README 记录）');
  }
  return errors;
}

// ---------- 检查 2：来源核验 ----------

// 网络不可用时按 D13 要求报错退出，不跳过（CI 能联网）。
async function fetchJson(url) {
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(30000) });
  } catch (e) {
    throw new Error('在线查询失败（网络不可用？）: ' + url + ' — ' + (e && e.message ? e.message : String(e)));
  }
  if (!res.ok) {
    throw new Error('在线查询返回 HTTP ' + res.status + ': ' + url);
  }
  return res.json();
}

async function pypiSha256For(dist, version, filename) {
  const url = 'https://pypi.org/pypi/' + encodeURIComponent(dist) + '/' + encodeURIComponent(version) + '/json';
  const json = await fetchJson(url);
  const hit = (Array.isArray(json.urls) ? json.urls : []).find((u) => u && u.filename === filename);
  if (!hit) {
    throw new Error('PyPI 上没有文件 ' + filename + '（' + dist + ' ' + version + '）');
  }
  const digest = hit.digests && hit.digests.sha256;
  if (typeof digest !== 'string' || !SHA256_RE.test(digest)) {
    throw new Error('PyPI 返回的 ' + filename + ' 没有 sha256 摘要');
  }
  return digest;
}

// source "local"：用 SDK 自己从源码重新构建 wheel（CPython 标准库
// 实现，构建是确定性的），必须与提交进 vendor/wheels/ 的 wheel 逐字节
// 相同——取代 PyPI / pyodide-lock 的外部来源核验。找不到可用的
// CPython 3（>=3.12 语义需要）时报错退出，不跳过。
function rebuildLocalWheel(repoRoot, entry) {
  const pythonBin = process.env.PYTHON || 'python';
  const pythonEnv = {
    ...process.env,
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
  };
  // entry.path 是 SDK 源码目录（顶层包本身）；build-wheel 的 src_dir 约定
  // 是“包含顶层包的目录”，因此取其父目录（packages/locus_capability_sdk
  // -> packages/）。
  const srcDir = path.dirname(path.join(repoRoot, entry.path));
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'locus-local-wheel-'));
  const probe = spawnSync(pythonBin, ['-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 12) else 1)'], {
    encoding: 'utf8',
    env: pythonEnv,
  });
  if (probe.error || probe.status !== 0) {
    fs.rmSync(outDir, { recursive: true, force: true });
    throw new Error('source "local" 需要 CPython >= 3.12 的 "' + pythonBin
      + '" 在 PATH 上（或用 PYTHON 指定），重建无法进行'
      + (probe.error ? '：' + probe.error.message : ''));
  }
  const summary = 'Locus capability authoring SDK: validate projects, build deterministic '
    + 'wheels and store-only .locus packages.';
  const r = spawnSync(pythonBin, [
    '-m', 'locus_capability_sdk', 'build-wheel', srcDir, entry.dist, entry.version, outDir,
    '--summary', summary,
  ], {
    encoding: 'utf8',
    env: { ...pythonEnv, PYTHONPATH: path.join(repoRoot, 'packages') },
  });
  if (r.error || r.status !== 0) {
    fs.rmSync(outDir, { recursive: true, force: true });
    throw new Error('从源码重建 wheel 失败（' + pythonBin + ' -m locus_capability_sdk）: '
      + ((r.stdout || '') + (r.stderr || '')).trim().slice(0, 400));
  }
  const rebuilt = path.join(outDir, entry.filename);
  if (!fs.existsSync(rebuilt)) {
    fs.rmSync(outDir, { recursive: true, force: true });
    throw new Error('重建输出缺少 ' + entry.filename + '（构建器输出与清单 filename 不一致？）');
  }
  const bytes = fs.readFileSync(rebuilt);
  fs.rmSync(outDir, { recursive: true, force: true });
  return bytes;
}

// source 核验：
//   - "pyodide-lock"：sha256 必须等于 vendor/pyodide-lock-0.26.4.json 里
//     对应包的记录，且文件名一致；
//   - "pypi"：在线查询 PyPI JSON API，sha256 必须等于该文件名的
//     digests.sha256；
//   - "local"：从源码重建 wheel，与提交的文件逐字节相同。
// 返回错误信息数组（空数组 = 通过）。
export async function checkVendorSources(repoRoot) {
  const errors = [];
  let entries;
  try {
    entries = loadVendorEntries(repoRoot);
  } catch (e) {
    return [e.message];
  }
  let lockIndex = null;
  try {
    const lock = loadPyodideLock(repoRoot);
    lockIndex = new Map(Object.keys(lock.packages || {}).map((k) => [normalizeDistName(k), lock.packages[k]]));
  } catch (e) {
    errors.push('读取 ' + VENDOR_DIR + '/' + PYODIDE_LOCK_NAME + ' 失败: ' + e.message);
  }

  for (const entry of entries) {
    const at = entry.id + '（' + entry.filename + '）';
    try {
      if (entry.source === 'pyodide-lock') {
        if (!lockIndex) {
          errors.push(at + ': 无法核验——' + PYODIDE_LOCK_NAME + ' 读取失败');
          continue;
        }
        const pkg = lockIndex.get(normalizeDistName(entry.dist));
        if (!pkg) {
          errors.push(at + ': ' + VENDOR_DIR + '/' + PYODIDE_LOCK_NAME + ' 里没有发行包 "' + entry.dist + '"');
        } else {
          if (pkg.file_name !== entry.filename) {
            errors.push(at + ': pyodide-lock 记录的文件名是 ' + JSON.stringify(pkg.file_name) + '，与清单不一致');
          }
          if (typeof pkg.sha256 !== 'string' || !SHA256_RE.test(pkg.sha256)) {
            errors.push(at + ': pyodide-lock 里该包没有合法的 sha256 记录');
          } else if (pkg.sha256 !== entry.sha256) {
            errors.push(at + ': sha256 与 pyodide-lock 记录不一致: 清单 ' + entry.sha256 + '，pyodide-lock ' + pkg.sha256);
          }
        }
      } else if (entry.source === 'pypi') {
        const actual = await pypiSha256For(entry.dist, entry.version, entry.filename);
        if (actual !== entry.sha256) {
          errors.push(at + ': sha256 与 PyPI 公布值不一致: 清单 ' + entry.sha256 + '，PyPI ' + actual);
        }
      } else if (entry.source === 'local') {
        const wheelPath = vendorWheelPath(repoRoot, entry);
        if (!fs.existsSync(wheelPath)) {
          errors.push(at + ': 缺少提交的 wheel 文件（本地重建核验无法进行）');
          continue;
        }
        const committed = fs.readFileSync(wheelPath);
        const rebuilt = rebuildLocalWheel(repoRoot, entry);
        if (Buffer.compare(committed, rebuilt) !== 0) {
          errors.push(at + ': 从源码重建的 wheel 与提交的 wheel 逐字节不同'
            + '（源码改了没有重新构建提交？重建 sha256 '
            + crypto.createHash('sha256').update(rebuilt).digest('hex') + '）');
        }
      } else {
        errors.push(at + ': 未知 source ' + JSON.stringify(entry.source));
      }
    } catch (e) {
      errors.push(at + ': ' + (e && e.message ? e.message : String(e)));
    }
  }
  return errors;
}
