#!/usr/bin/env node
/**
 * Build a clean PHP + static release for Apache shared hosting.
 * Node.js is used only on the development machine; it is not a runtime
 * dependency of the generated release.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RELEASE = path.join(ROOT, "release", "php");
const RELEASE_NAME = "win98-speech-studio-edge-php";
const ZIP_PATH = path.join(ROOT, "release", `${RELEASE_NAME}.zip`);
const TAR_PATH = path.join(ROOT, "release", `${RELEASE_NAME}.tar.gz`);
const DIST_ZIP_PATH = path.join(ROOT, "dist", `${RELEASE_NAME}.zip`);
const DIST_TAR_PATH = path.join(ROOT, "dist", `${RELEASE_NAME}.tar.gz`);
const VIEWER_ZIP_PATH = path.join(ROOT, `${RELEASE_NAME}.zip`);
const VIEWER_TAR_PATH = path.join(ROOT, `${RELEASE_NAME}.tar.gz`);
const releaseOnly = process.argv.includes("--release-only");

function run(command, args, options = {}) {
  return execFileSync(command, args, {
    cwd: ROOT,
    stdio: "inherit",
    ...options,
  });
}

function hasCommand(command) {
  return spawnSync(command, ["--version"], { stdio: "ignore" }).status === 0;
}

function hasPhpSyntaxCheck() {
  const result = spawnSync("php", ["-r", "exit(0);"], { stdio: "ignore" });
  return result.status === 0;
}

async function copyFile(source, destination) {
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.copyFile(source, destination);
}

async function copyDirectory(source, destination) {
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.cp(source, destination, { recursive: true, dereference: false });
}

async function listFiles(directory, base = directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const absolute = path.join(directory, entry.name);
    const relative = path.relative(base, absolute).split(path.sep).join("/");
    if (entry.isDirectory()) {
      files.push(...await listFiles(absolute, base));
    } else if (entry.isFile()) {
      files.push(relative);
    } else {
      throw new Error(`Unexpected non-regular file in release: ${relative}`);
    }
  }
  return files;
}

function validateReleaseFiles(files) {
  const required = [
    "index.html",
    ".htaccess",
    "DEPLOY_PHP.md",
    "api/tts.php",
    "api/edge-tts.php",
    "api/THIRD_PARTY_NOTICES.md",
    "cache/.gitkeep",
    "win98-assets/asset-manifest.json",
    "win98-assets/win98/asset-manifest.json",
    "win98-assets/xp/asset-manifest.json",
    "win98-assets/7/asset-manifest.json",
    "win98-assets/10/asset-manifest.json",
  ];
  for (const file of required) {
    if (!files.includes(file)) throw new Error(`Release is missing required file: ${file}`);
  }
  if (!files.some((file) => file.startsWith("assets/") && file.endsWith(".js"))) {
    throw new Error("Release is missing the built JavaScript bundle.");
  }
  if (!files.some((file) => file.startsWith("win98-assets/") && file.endsWith(".json"))) {
    throw new Error("Release is missing the Win98 asset manifest.");
  }
  for (const file of files) {
    const segments = file.split("/");
    const basename = segments.at(-1);
    if (basename === ".env" || basename.startsWith(".env.")) {
      throw new Error(`Refusing to package environment file: ${file}`);
    }
    if (/(?:^|\/)(?:id_rsa|id_dsa|id_ecdsa|id_ed25519|\.ssh|\.aws|\.config)(?:\/|$)/.test(file)
      || /\.(?:pem|key|p12|pfx|jks|keystore)$/i.test(file)) {
      throw new Error(`Refusing to package possible secret/key file: ${file}`);
    }
    if (segments.some((segment) => [".git", "node_modules", "src", "server", "tests"].includes(segment))) {
      throw new Error(`Refusing to package source/VCS directory: ${file}`);
    }
  }
}

async function validateThemeAssets(files) {
  const themes = ["win98", "xp", "7", "10"];
  const requiredPrefixes = ["icons/", "cursors/", "controls/", "sounds/", "frames/", "gradients/"];
  const fileSet = new Set(files);
  for (const theme of themes) {
    const manifestPath = path.join(RELEASE, "win98-assets", theme, "asset-manifest.json");
    let manifest;
    try {
      manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
    } catch (error) {
      throw new Error(`Cannot read theme asset manifest ${theme}: ${error.message}`);
    }
    if (manifest.theme !== theme || !manifest.files || typeof manifest.files !== "object") {
      throw new Error(`Invalid asset manifest for theme: ${theme}`);
    }
    const logicalFiles = Object.keys(manifest.files);
    for (const prefix of requiredPrefixes) {
      if (!logicalFiles.some((file) => file.startsWith(prefix))) {
        throw new Error(`Theme ${theme} is missing ${prefix} assets`);
      }
    }
    for (const [logical, entry] of Object.entries(manifest.files)) {
      const relative = `win98-assets/${theme}/${logical}`;
      if (entry.ok) {
        if (!fileSet.has(relative)) throw new Error(`Theme ${theme} manifest references missing file: ${relative}`);
      } else if (!entry.fallback || !fileSet.has(`win98-assets/${theme}/${entry.fallback}`)) {
        throw new Error(`Theme ${theme} has no fallback for: ${relative}`);
      }
    }
  }
}

function makeZip() {
  if (hasCommand("zip")) {
    run("zip", ["-qr", ZIP_PATH, "."], { cwd: RELEASE });
    return;
  }
  if (hasCommand("python3")) {
    const code = `
import os, sys, zipfile
root, target = sys.argv[1:3]
with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as archive:
    for base, dirs, files in os.walk(root):
        dirs.sort()
        for name in sorted(files):
            filename = os.path.join(base, name)
            archive.write(filename, os.path.relpath(filename, root))
`;
    run("python3", ["-c", code, RELEASE, ZIP_PATH]);
    return;
  }
  throw new Error("ZIP creation requires zip or python3.");
}

function makeTar() {
  if (hasCommand("tar")) {
    run("tar", ["-czf", TAR_PATH, "-C", RELEASE, "."]);
    return;
  }
  if (hasCommand("python3")) {
    const code = `
import os, sys, tarfile
root, target = sys.argv[1:3]
with tarfile.open(target, 'w:gz') as archive:
    for base, dirs, files in os.walk(root):
        dirs.sort()
        for name in sorted(files):
            filename = os.path.join(base, name)
            archive.add(filename, arcname=os.path.relpath(filename, root))
`;
    run("python3", ["-c", code, RELEASE, TAR_PATH]);
    return;
  }
  throw new Error("TAR.GZ creation requires tar or python3.");
}

function validateArchives(expectedFiles) {
  if (hasCommand("python3")) {
    const code = `
import json, re, sys, zipfile, tarfile
zip_path, tar_path, expected_json = sys.argv[1:4]
expected = set(json.loads(expected_json))
required = {'index.html', '.htaccess', 'DEPLOY_PHP.md',
            'api/tts.php', 'api/edge-tts.php', 'api/THIRD_PARTY_NOTICES.md',
            'cache/.gitkeep', 'win98-assets/asset-manifest.json',
            'win98-assets/win98/asset-manifest.json', 'win98-assets/xp/asset-manifest.json',
            'win98-assets/7/asset-manifest.json', 'win98-assets/10/asset-manifest.json'}
forbidden_dirs = {'.git', 'node_modules', 'src', 'server', 'tests'}
secret_name = re.compile(r'(?:^|/)(?:id_rsa|id_dsa|id_ecdsa|id_ed25519|[.]ssh|[.]aws|[.]config)(?:/|$)')
secret_ext = re.compile(r'[.](?:pem|key|p12|pfx|jks|keystore)$', re.I)
def clean(name):
    while name.startswith('./'):
        name = name[2:]
    return name
def check(names, label):
    names = [clean(n) for n in names if n not in ('', '.', './') and not n.endswith('/')]
    if len(names) != len(set(names)):
        raise RuntimeError(label + ' contains duplicate entries')
    missing = (required | expected).difference(names)
    if missing:
        raise RuntimeError(label + ' missing: ' + ', '.join(sorted(missing)))
    for name in names:
        parts = name.split('/')
        basename = parts[-1]
        if not name or name.startswith('/') or '..' in parts:
            raise RuntimeError(label + ' contains unsafe path: ' + name)
        if basename == '.env' or basename.startswith('.env.'):
            raise RuntimeError(label + ' contains environment file: ' + name)
        if secret_name.search(name) or secret_ext.search(name):
            raise RuntimeError(label + ' contains possible secret: ' + name)
        if forbidden_dirs.intersection(parts):
            raise RuntimeError(label + ' contains forbidden directory: ' + name)
        if name not in expected:
            raise RuntimeError(label + ' contains unexpected file: ' + name)
    return sorted(names)
with zipfile.ZipFile(zip_path) as archive:
    bad = archive.testzip()
    if bad:
        raise RuntimeError('ZIP CRC failure: ' + bad)
    zip_names = check(archive.namelist(), 'ZIP')
with tarfile.open(tar_path, 'r:gz') as archive:
    tar_names = check([member.name for member in archive.getmembers() if member.isfile()], 'TAR')
    for member in archive.getmembers():
        if member.issym() or member.islnk():
            raise RuntimeError('TAR contains a link: ' + member.name)
        if member.isfile():
            extracted = archive.extractfile(member)
            if extracted is None:
                raise RuntimeError('TAR contains an unreadable file: ' + member.name)
            extracted.read()  # Empty files such as cache/.gitkeep are valid.
print(json.dumps({'zip': zip_names, 'tar': tar_names}))
`;
    const output = run("python3", ["-c", code, ZIP_PATH, TAR_PATH, JSON.stringify(expectedFiles)], { encoding: "utf8", stdio: "pipe" });
    return JSON.parse(output.toString());
  }

  // Fallback for machines without Python: test both archive formats with the
  // system tools. The allowlist above still checks the clean release folder.
  if (!hasCommand("unzip") || !hasCommand("tar")) {
    throw new Error("Archive verification requires python3, unzip, and tar.");
  }
  run("unzip", ["-t", ZIP_PATH], { stdio: "pipe" });
  run("tar", ["-tzf", TAR_PATH], { stdio: "pipe" });
  return { zip: [], tar: [] };
}

async function main() {
  console.log("[php-release] typecheck");
  run("npm", ["run", "typecheck"]);
  console.log("[php-release] frontend");
  run("npm", ["run", "build:client"]);
  console.log("[php-release] assets");
  run("npm", ["run", "prepare:assets"]);
  if (hasPhpSyntaxCheck()) {
    console.log("[php-release] PHP syntax");
    run("php", ["-l", path.join(ROOT, "api", "tts.php")]);
    run("php", ["-l", path.join(ROOT, "api", "edge-tts.php")]);
  } else {
    console.log("[php-release] php not installed; skipping php -l (WASM checks can be used instead)");
  }

  await fs.rm(RELEASE, { recursive: true, force: true });
  await fs.mkdir(RELEASE, { recursive: true });
  await copyFile(path.join(ROOT, "dist", "client", "index.html"), path.join(RELEASE, "index.html"));
  await copyDirectory(path.join(ROOT, "dist", "client", "assets"), path.join(RELEASE, "assets"));
  await copyDirectory(path.join(ROOT, "dist", "win98-assets"), path.join(RELEASE, "win98-assets"));
  await copyFile(path.join(ROOT, "api", "tts.php"), path.join(RELEASE, "api", "tts.php"));
  await copyFile(path.join(ROOT, "api", "edge-tts.php"), path.join(RELEASE, "api", "edge-tts.php"));
  await copyDirectory(path.join(ROOT, "api", "licenses"), path.join(RELEASE, "api", "licenses"));
  await copyFile(path.join(ROOT, "api", "THIRD_PARTY_NOTICES.md"), path.join(RELEASE, "api", "THIRD_PARTY_NOTICES.md"));
  await copyFile(path.join(ROOT, "php", ".htaccess"), path.join(RELEASE, ".htaccess"));
  await copyFile(path.join(ROOT, "php", "DEPLOY_PHP.md"), path.join(RELEASE, "DEPLOY_PHP.md"));
  await fs.mkdir(path.join(RELEASE, "cache"), { recursive: true });
  await fs.writeFile(path.join(RELEASE, "cache", ".gitkeep"), "");

  const files = await listFiles(RELEASE);
  validateReleaseFiles(files);
  await validateThemeAssets(files);
  console.log(`[php-release] clean release: ${files.length} files -> ${RELEASE}`);
  if (releaseOnly) {
    console.log(`[php-release] release-only mode; archives skipped`);
    return;
  }

  await fs.rm(ZIP_PATH, { force: true });
  await fs.rm(TAR_PATH, { force: true });
  makeZip();
  makeTar();
  const archives = validateArchives(files);
  await fs.mkdir(path.dirname(DIST_ZIP_PATH), { recursive: true });
  await copyFile(ZIP_PATH, DIST_ZIP_PATH);
  await copyFile(TAR_PATH, DIST_TAR_PATH);
  await copyFile(ZIP_PATH, VIEWER_ZIP_PATH);
  await copyFile(TAR_PATH, VIEWER_TAR_PATH);
  console.log(`[php-release] ZIP: ${ZIP_PATH}`);
  console.log(`[php-release] TAR.GZ: ${ TAR_PATH }`);
  console.log(`[php-release] copies: ${DIST_ZIP_PATH} and ${DIST_TAR_PATH}`);
  console.log(`[php-release] viewer copies: ${VIEWER_ZIP_PATH} and ${VIEWER_TAR_PATH}`);
  console.log(`[php-release] archive entries (${archives.zip.length || files.length}):`);
  for (const file of files) console.log(`  ${file}`);
}

main().catch((error) => {
  console.error("[php-release] failed:", error);
  process.exit(1);
});
