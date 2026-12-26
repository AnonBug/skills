#!/usr/bin/env node
// Compare an authenticated, complete "aliyun oss ls" export to physical paths.
// Read the scoped listing, never GET a complete collection of images.
import fs from "node:fs/promises";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { args, read, write, resourceKey } from "./oss-audit.mjs";

export function compareInventory(catalog, archive, prefix, listing) {
  assert(
    /^media\/(?:[\w-][\w.-]*\/)+$/.test(prefix) &&
      !prefix.startsWith("media/ref/"),
    "Expected a physical prefix like media/collection/",
  );
  const files = new Map();
  let total,
    lines = 0;
  for (const line of listing.split(/\r?\n/)) {
    const footer = line.match(/^Object Number is:\s*(\d+)\s*$/);
    if (footer) {
      assert.equal(total, undefined);
      total = Number(footer[1]);
      continue;
    }
    if (!line.includes("oss://")) continue;
    const match = line.match(
      /^\d{4}-\d\d-\d\d\s+\d\d:\d\d:\d\d\s+[+-]\d{4}\s+\S+\s+(\d+)\s+\S+\s+\S+\s+oss:\/\/halfbvg-art-assets\/where-is-art\/(\S+)\s*$/,
    );
    assert(
      match && match[2].startsWith(prefix),
      "Wrong bucket/prefix or unknown ls format",
    );
    const [, bytes, key] = match;
    lines++;
    if (key.endsWith("/") && Number(bytes) === 0) continue;
    assert(!files.has(key), "Duplicate listing row");
    files.set(key, Number(bytes));
  }
  assert(
    total > 0 && total === lines,
    "Incomplete or empty recursive listing; verify pagination and CLI exit status",
  );
  const refs = new Map();
  const works = new Set(catalog.artworks.map((w) => w.id));
  const main = new Set(catalog.images.map((i) => i.id));
  const extra = archive.images.filter(
    (i) => works.has(i.artworkId) && !main.has(i.id),
  );
  for (const image of [...catalog.images, ...extra]) {
    for (const part of ["thumbnail", "preview", "delivery"]) {
      const resource = image[part],
        key = resourceKey(resource?.url);
      assert(key, "Invalid resource path for " + image.id);
      if (!key.startsWith(prefix)) continue;
      assert(!refs.has(key), "Duplicate physical key " + key);
      refs.set(key, { imageId: image.id, part, bytes: resource.bytes });
    }
  }
  const missing = [],
    mismatch = [],
    unknownSize = [];
  for (const [key, info] of refs) {
    if (!files.has(key)) missing.push(key);
    else if (
      !files.get(key) ||
      (Number.isSafeInteger(info.bytes) && files.get(key) !== info.bytes)
    )
      mismatch.push({ key, actual: files.get(key), ...info });
    else if (!Number.isSafeInteger(info.bytes)) unknownSize.push(key);
  }
  // Includes potential DZI tiles, processing originals and historical assets. Never delete from this report.
  const unreferenced = [...files.keys()].filter((k) => !refs.has(k));
  return {
    prefix,
    files: files.size,
    references: refs.size,
    missing,
    mismatch,
    unknownSize,
    unreferenced,
  };
}

async function main() {
  const o = args(["inventory", ...process.argv.slice(2)]);
  for (const name of ["snapshot", "prefix", "listing", "out"])
    assert(o[name], "Missing --" + name);
  const report = compareInventory(
    await read(path.join(o.snapshot, "catalog.json")),
    await read(path.join(o.snapshot, "media-archive.json")),
    o.prefix,
    await fs.readFile(o.listing, "utf8"),
  );
  await write(o.out, report);
  console.log(
    JSON.stringify(
      Object.fromEntries(
        Object.entries(report).map(([k, v]) => [
          k,
          Array.isArray(v) ? v.length : v,
        ]),
      ),
      null,
      2,
    ),
  );
  if (!report.references || report.missing.length || report.mismatch.length)
    process.exitCode = 2;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  process.umask(0o077);
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
