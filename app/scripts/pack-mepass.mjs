// Packs the mini-app build (dist-mepass/) into the zip ME's Open Platform takes.
//
// What ME's portal accepts (mepassportal-open.mec.me, its own code, read 2026-11-30):
// - a version's package is one ".zip" (the upload's accept=".zip", maxCount 1);
// - at most 5,242,880 bytes (5 MB) for a developer account, 10 MB for an official one
//   (constants _d = 5242880 and EN = 0xa00000 in the portal's config module);
// - the portal renames it <appCode>__V<version>__[debugger__]<time>.zip itself, so the
//   name here is only for Eddy.
// The layout inside the zip isn't documented. This puts index.html at the root and
// keeps every path relative (vite base "./"), which loads from any folder or scheme.
//
//   node scripts/pack-mepass.mjs [version]     (npm run build:mepass runs it)
import { readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { deflateRawSync, crc32 } from "node:zlib";

export const MAX_BYTES = 5_242_880;
const root = new URL("..", import.meta.url).pathname;
const dist = join(root, "dist-mepass");

function files(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

/** A plain zip (deflate, no extras): local headers, then the central directory. */
export function zip(entries) {
  const local = [];
  const central = [];
  let off = 0;
  // a fixed timestamp (2026-01-01 00:00) so the same build gives the same bytes
  const time = 0, date = ((2026 - 1980) << 9) | (1 << 5) | 1;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const comp = deflateRawSync(data, { level: 9 });
    const useDeflate = comp.length < data.length;
    const body = useDeflate ? comp : data;
    const crc = crc32(data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(0x0800, 6); // UTF-8 names
    h.writeUInt16LE(useDeflate ? 8 : 0, 8);
    h.writeUInt16LE(time, 10);
    h.writeUInt16LE(date, 12);
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(body.length, 18);
    h.writeUInt32LE(data.length, 22);
    h.writeUInt16LE(nameBuf.length, 26);
    h.writeUInt16LE(0, 28);
    local.push(h, nameBuf, body);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(useDeflate ? 8 : 0, 10);
    c.writeUInt16LE(time, 12);
    c.writeUInt16LE(date, 14);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(body.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(nameBuf.length, 28);
    c.writeUInt32LE(off, 42);
    central.push(c, nameBuf);
    off += 30 + nameBuf.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(off, 16);
  return Buffer.concat([...local, cd, end]);
}

/** The checks a package must pass before it goes to ME. Returns a list of problems. */
export function problems(entries) {
  const out = [];
  const names = entries.map((e) => e.name);
  if (!names.includes("index.html")) out.push("no index.html at the root");
  for (const { name, data } of entries) {
    if (/\.map$|(^|\/)\.env|\.key$/.test(name)) out.push(`${name} must not ship`);
    if (/\.(html|css|js)$/.test(name)) {
      const t = data.toString("utf8");
      // root-absolute paths break when the host serves the zip from a folder or a file URL
      const abs = t.match(/(?:src|href)=["']\/(?!\/)[^"']*/g);
      if (abs) out.push(`${name} has root-absolute paths: ${abs.slice(0, 3).join(", ")}`);
      // the build must never carry a seed phrase or key-like secret
      if (/RILLO_[A-Z_]*MNEMONIC\s*[:=]\s*["'][a-z]/.test(t)) out.push(`${name} contains a mnemonic`);
    }
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const version = process.argv[2] ?? JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
  if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version)) throw new Error(`version ${version} must be X.Y.Z (ME's rule: each part up to 9999)`);
  const entries = files(dist)
    .map((p) => ({ name: relative(dist, p).split(sep).join("/"), data: readFileSync(p) }))
    .sort((a, b) => (a.name === "index.html" ? -1 : b.name === "index.html" ? 1 : a.name.localeCompare(b.name)));
  const bad = problems(entries);
  if (bad.length) {
    console.error("refused:\n  " + bad.join("\n  "));
    process.exit(1);
  }
  const buf = zip(entries);
  if (buf.length > MAX_BYTES) {
    console.error(`refused: ${buf.length} bytes is over ME's 5 MB package limit`);
    process.exit(1);
  }
  mkdirSync(join(root, "release"), { recursive: true });
  const out = join(root, "release", `rillo-mepass-${version}.zip`);
  writeFileSync(out, buf);
  console.log(`${relative(root, out)}  ${entries.length} files, ${buf.length.toLocaleString("en-US")} bytes (ME's limit ${MAX_BYTES.toLocaleString("en-US")})`);
}
