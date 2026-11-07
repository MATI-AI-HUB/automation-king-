import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../media-library");
const manifestPath = process.argv[2] || path.join(root, "manifest.json");
const fail = (message) => { console.error(`Manifest error: ${message}`); process.exitCode = 1; };

const allowedUsage = new Set(["illustrative", "editorial"]);
const allowedLicenses = new Set(["Pexels License", "Pixabay Content License", "CC0", "CC BY", "CC BY-SA", "Public Domain", "Permission Granted"]);
try {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  if (!Array.isArray(manifest.assets)) throw new Error("assets must be an array");
  const seen = new Set();
  const manifestRoot = await realpath(path.dirname(manifestPath));
  for (const [index, asset] of manifest.assets.entries()) {
    const label = `assets[${index}]`;
    for (const key of ["file", "source_url", "creator", "license", "license_url", "sha256", "usage"]) {
      if (typeof asset[key] !== "string" || !asset[key].trim()) fail(`${label} missing ${key}`);
    }
    if (!asset.file) continue;
    if (path.isAbsolute(asset.file) || asset.file.split(/[\\/]/).includes("..")) { fail(`${label} path traversal`); continue; }
    if (!/^https:\/\//i.test(asset.source_url || "")) fail(`${label} source_url must be HTTPS`);
    if (!/^https:\/\//i.test(asset.license_url || "")) fail(`${label} license_url must be HTTPS`);
    if (!allowedLicenses.has(asset.license)) fail(`${label} license is not in the reviewed allowlist`);
    if (!allowedUsage.has(asset.usage)) fail(`${label} usage must be illustrative or editorial`);
    if (!/^[a-f0-9]{64}$/i.test(asset.sha256 || "")) fail(`${label} sha256 must be 64 hex chars`);
    if (seen.has(asset.file)) fail(`${label} duplicate file path`);
    seen.add(asset.file);
    try {
      const resolved = await realpath(path.resolve(path.dirname(manifestPath), asset.file));
      if (!resolved.startsWith(manifestRoot + path.sep)) { fail(`${label} resolves outside media library`); continue; }
      const bytes = await readFile(resolved);
      const digest = createHash("sha256").update(bytes).digest("hex");
      if (digest !== asset.sha256.toLowerCase()) fail(`${label} checksum mismatch`);
    } catch { fail(`${label} file missing or unreadable`); }
    if (asset.usage === "illustrative" && asset.on_screen_label !== "প্রতীকী ফুটেজ") {
      fail(`${label} illustrative media must carry on_screen_label "প্রতীকী ফুটেজ"`);
    }
  }
  if (process.exitCode) process.exit(process.exitCode);
  console.log(`Manifest OK: ${manifest.assets.length} asset(s)`);
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
