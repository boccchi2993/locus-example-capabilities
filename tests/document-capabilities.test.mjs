import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPyodide } from 'pyodide';
import { readLocusArchive } from 'locus-browser-agent-runtime/src/locus-archive.js';
import { createCapabilityPackages } from 'locus-browser-agent-runtime/src/capability-packages.js';
import { buildCapability, capabilitiesDir } from '../scripts/build.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const artifacts = path.join(repo, 'artifacts', 'documents');
const text = new TextDecoder();
const listedCapabilities = JSON.parse(fs.readFileSync(path.join(repo, 'catalog.json'), 'utf8'));
const pendingCatalog = path.join(repo, 'catalog.pending.json');
if (fs.existsSync(pendingCatalog)) {
  listedCapabilities.push(...JSON.parse(fs.readFileSync(pendingCatalog, 'utf8')));
}
const service = createCapabilityPackages({
  persistence: { loadCapabilityPackages: async () => [] },
  manager: {},
  now: () => '1970-01-01T00:00:00.000Z',
});

async function inspectPackage(bytes, id) {
  const analysis = await service.analyze(bytes);
  assert.equal(analysis.ok, true, JSON.stringify(analysis.diagnostics));
  const archive = await readLocusArchive(bytes);
  assert.equal(archive.ok, true, JSON.stringify(archive.diagnostics));
  const capability = JSON.parse(text.decode(archive.files.get('capability.json'))).capability;
  assert.equal(capability.id, id);
  return { files: archive.files, capability };
}

async function build(id) {
  const { bytes } = await buildCapability(path.join(capabilitiesDir, id));
  const pkg = await inspectPackage(bytes, id);
  return { ...pkg, sha256: createHash('sha256').update(bytes).digest('hex') };
}

function writeWheels(py, pkg, dir) {
  py.FS.mkdirTree(dir);
  return pkg.capability.plugins.map(id => {
    const root = 'plugins/' + id + '/';
    const descriptor = JSON.parse(text.decode(pkg.files.get(root + 'plugin.json')));
    const artifact = descriptor.artifacts[0].path;
    const wheelPath = dir + '/' + path.posix.basename(artifact);
    py.FS.writeFile(wheelPath, pkg.files.get(root + artifact));
    return wheelPath;
  });
}

// Run the shipped example verbatim and check the actual bytes it produced.
function pythonExample(markdown) {
  const blocks = pythonBlocks(markdown);
  assert.equal(blocks.length, 1);
  return blocks[0];
}

function pythonBlocks(markdown) {
  return [...markdown.matchAll(/^```python\n([\s\S]*?)^```$/gm)].map(match => match[1]);
}

function skillSource(pkg, id) {
  const source = pkg.files.get('skills/' + id + '/SKILL.md');
  assert.ok(source, 'missing packaged skill ' + id);
  return text.decode(source).replace(/\r\n/g, '\n');
}

function saveArtifact(py, name, pathname = '/mnt/download/' + name) {
  const bytes = py.FS.readFile(pathname);
  fs.mkdirSync(artifacts, { recursive: true });
  fs.writeFileSync(path.join(artifacts, name), bytes);
  return bytes;
}

async function startPython(authoring) {
  const py = await loadPyodide();
  py.FS.mkdirTree('/mnt/download');
  py.FS.mkdirTree('/mnt/upload');
  const [sdkWheel] = writeWheels(py, authoring, '/tmp/sdk-wheel');
  py.runPython(
    'import sys\nfrom zipfile import ZipFile\n'
    + 'with ZipFile(' + JSON.stringify(sdkWheel) + ') as wheel:\n'
    + '    wheel.extractall("/opt/authoring-sdk")\n'
    + 'sys.path.insert(0, "/opt/authoring-sdk")\n'
    + 'import locus_capability_sdk as sdk\n',
  );
  return py;
}

const authoring = await build('capability-authoring');
const py = await startPython(authoring);

for (const id of ['word-docx', 'excel-openpyxl', 'pdf-tools']) {
  const pkg = await build(id);
  const { version, displayName, description } = pkg.capability;
  const matches = listedCapabilities.filter(entry => entry.id === id && entry.version === version);
  assert.equal(matches.length, 1, id + '@' + version + ' must have exactly one catalog entry');
  const [entry] = matches;
  assert.equal(entry.name, displayName);
  assert.equal(entry.summary, description);
  assert.equal(entry.sha256, pkg.sha256);
  const download = new URL(entry.downloadUrl);
  assert.equal(download.protocol, 'https:');
  assert.ok(download.pathname.endsWith('/' + id + '-' + version + '.locus'));
  assert.ok(Array.isArray(entry.tags) && entry.tags.length > 0);
  console.log('PASS catalog entry matches the built package ' + id + '@' + version);
  const wheelPaths = writeWheels(py, pkg, '/tmp/' + id);
  const site = '/opt/' + id;
  py.runPython('sdk.test_site(' + JSON.stringify(wheelPaths) + ', site=' + JSON.stringify(site) + ')');
  py.runPython([
    'from pathlib import Path',
    'import importlib',
    ...pkg.capability.plugins.flatMap(pluginId => {
      const descriptor = JSON.parse(text.decode(pkg.files.get('plugins/' + pluginId + '/plugin.json')));
      return descriptor.plugin.provides.pythonImports.map(name =>
        'assert Path(importlib.import_module(' + JSON.stringify(name)
        + ').__file__).is_relative_to(' + JSON.stringify(site) + ')');
    }),
  ].join('\n'));

  if (id === 'pdf-tools') {
    // A two-page PDF with a real font and content streams in its page objects.
    py.runPython(`
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

writer = PdfWriter()
for label in (b"First PDF page", b"Second PDF page"):
    page = writer.add_blank_page(width=200, height=200)
    font = DictionaryObject({
        NameObject("/Type"): NameObject("/Font"),
        NameObject("/Subtype"): NameObject("/Type1"),
        NameObject("/BaseFont"): NameObject("/Helvetica"),
    })
    page[NameObject("/Resources")] = DictionaryObject({
        NameObject("/Font"): DictionaryObject({NameObject("/F1"): font}),
    })
    stream = DecodedStreamObject()
    stream.set_data(b"BT /F1 12 Tf 20 100 Td (" + label + b") Tj ET")
    page[NameObject("/Contents")] = stream
writer.write("/mnt/upload/sample.pdf")
`);
    saveArtifact(py, 'sample.pdf', '/mnt/upload/sample.pdf');
  }

  py.runPython(pythonExample(skillSource(pkg, id)));
}

py.runPython(String.raw`
from docx import Document
from openpyxl import load_workbook
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile

def verify_ooxml(filename, main_part):
    with ZipFile(filename) as archive:
        assert archive.testzip() is None
        ElementTree.fromstring(archive.read("[Content_Types].xml"))
        return ElementTree.fromstring(archive.read(main_part))

word = "/mnt/download/status-report.docx"
verify_ooxml(word, "word/document.xml")
report = Document(word)
assert report.paragraphs[0].text == "Project status"
assert report.paragraphs[-1].style.name == "List Bullet"
assert report.tables[0].cell(1, 1).text == "Complete"

excel = "/mnt/download/inventory.xlsx"
verify_ooxml(excel, "xl/workbook.xml")
sheet = load_workbook(excel)["Inventory"]
assert sheet["B2"].value == 12 and sheet["C2"].value == 3.5
assert sheet["D2"].value == "=B2*C2" and sheet["D4"].value == "=SUM(D2:D3)"
assert sheet.auto_filter.ref == "A1:D3" and sheet.freeze_panes == "A2"

result = Path("/mnt/download/pdf-text.txt").read_text(encoding="utf-8")
assert result == "--- Page 1 ---\nFirst PDF page\n\n--- Page 2 ---\nSecond PDF page\n\n"
`);
for (const name of ['status-report.docx', 'inventory.xlsx', 'pdf-text.txt']) {
  console.log('PASS Pyodide generated and verified ' + name + ' (' + saveArtifact(py, name).length + ' bytes)');
}

// Replay the packaged @capability-authoring Word example in a fresh Pyodide
// worker. Mirror the download step with vendored bytes and checked-in metadata.
const authorPy = await startPython(authoring);
const source = skillSource(authoring, 'capability-authoring');
const section = source.match(/^### 6\.2 [^\n]+\n([\s\S]*?)^## 7\./m)?.[1];
assert.ok(section, 'missing Word authoring example');

const project = '/mnt/workspace/capabilities/word-report-builder';
authorPy.FS.mkdirTree(project);
const fileBlocks = [...section.matchAll(/^\*\*([\w./-]+)\*\*\n\n(`{3,})[a-z]+\n([\s\S]*?)^\2$/gm)];
assert.deepEqual(fileBlocks.map(match => match[1]),
  ['capability.json', 'locus.json', 'skills/docx-report/skill.json', 'skills/docx-report/SKILL.md']);
for (const [, file, , contents] of fileBlocks) {
  const filename = project + '/' + file;
  authorPy.FS.mkdirTree(path.posix.dirname(filename));
  authorPy.FS.writeFile(filename, contents);
}
const vendor = JSON.parse(fs.readFileSync(path.join(repo, 'vendor', 'wheels.json'), 'utf8'));
authorPy.FS.mkdirTree('/tmp/wheels');
for (const id of ['py-lxml', 'py-typing-extensions', 'py-python-docx']) {
  const { filename } = vendor.find(entry => entry.id === id);
  authorPy.FS.writeFile('/tmp/wheels/' + filename, fs.readFileSync(path.join(repo, 'vendor', 'wheels', filename)));
}
authorPy.FS.mkdirTree('/tmp/wheel-meta');
for (const [destination, fixture] of Object.entries({
  'python-docx.json': 'pypi-word.json',
  'typing-extensions.json': 'pypi-typing.json',
  'pyodide-lock.json': 'pyodide-lock-0.26.4-min.json',
})) {
  authorPy.FS.writeFile('/tmp/wheel-meta/' + destination,
    fs.readFileSync(path.join(repo, 'tests', 'fixtures', 'wheel-meta', fixture)));
}

const commands = [...section.matchAll(/^python <<'PY'\n([\s\S]*?)^PY$/gm)].map(match => match[1]);
assert.equal(commands.length, 3, 'expected verify, materialize and package commands');
const smoke = pythonBlocks(section).find(block => block.includes('sdk.test_site('));
assert.ok(smoke, 'missing pre-package Word smoke block');
authorPy.FS.chdir(project);
authorPy.runPython(commands[0]);
authorPy.runPython(commands[1]);
authorPy.runPython(smoke);
authorPy.runPython(commands[2]);
const authored = saveArtifact(authorPy, 'word-report-builder-1.0.0.locus');
const installed = await inspectPackage(authored, 'word-report-builder');

// Install from the generated .locus in a fresh interpreter. This avoids
// reusing modules from the pre-packaging test_site smoke.
const wordPy = await startPython(authoring);
const installedWheelPaths = writeWheels(wordPy, installed, '/tmp/authored-wheels');
wordPy.runPython('sdk.test_site(' + JSON.stringify(installedWheelPaths) + ')');
wordPy.runPython(pythonExample(skillSource(installed, 'docx-report')));
wordPy.runPython(`
from docx import Document
from zipfile import ZipFile

filename = "/mnt/download/quarterly-report.docx"
with ZipFile(filename) as archive:
    assert archive.testzip() is None
    assert "word/document.xml" in archive.namelist()
report = Document(filename)
assert report.paragraphs[0].text == "Quarterly Report"
assert [p.text for p in report.paragraphs if p.style.name == "List Bullet"] == [
    "Revenue up 12%", "Two new capabilities installed"
]
assert report.tables[0].cell(1, 1).text == "3"
`);
console.log('PASS @capability-authoring built and inspected Word Report Builder (' + authored.length
  + ' bytes), then generated and reopened quarterly-report.docx ('
  + saveArtifact(wordPy, 'quarterly-report.docx').length + ' bytes)');
