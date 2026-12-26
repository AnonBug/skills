#!/usr/bin/env node
// Local preparation only; never writes to OSS. Node >=22.
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { pathToFileURL } from "node:url";
import {
  args,
  read,
  write,
  sha,
  revisionOf,
  loadSnapshot,
  checkSnapshot,
  inspect,
} from "./oss-audit.mjs";

import { buildMedia } from "./media-check.mjs";

export async function prepare(o) {
  for (const k of ["snapshot", "catalog", "plan", "web-root", "out"])
    assert(o[k], `Missing --${k}`);
  const allowed = ["command", "snapshot", "catalog", "plan", "web-root", "out"];
  for (const k of Object.keys(o))
    assert(allowed.includes(k), `Unknown option: ${k}`);
  // Audit before loading repository code or creating any output.
  const metadata = await read(path.join(o.snapshot, "snapshot.json"));
  assert.equal(
    metadata.candidate,
    false,
    "Cannot prepare from a synthetic candidate snapshot",
  );
  for (const name of [
    "current",
    "catalog",
    "catalog-index",
    "media-archive",
    "media-policy",
    "topic-directory",
  ])
    assert.equal(
      sha(await fs.readFile(path.join(o.snapshot, name + ".json"))),
      metadata.documents[name].sha256,
      "Snapshot edited locally: " + name,
    );
  const { out: unusedOut, ...auditOptions } = o;
  const report = await checkSnapshot(auditOptions);
  assert.equal(report.errors.length, 0, report.errors.slice(0, 12).join("\n"));
  const s = await loadSnapshot(o.snapshot),
    catalog = await read(o.catalog),
    revision = revisionOf(catalog);
  assert.notEqual(
    revision,
    s.current.revision,
    "No new catalogue revision to publish",
  );
  const webRoot = path.resolve(o["web-root"]);
  for (const name of ["catalog", "mobile-catalog", "access"])
    await fs.access(path.join(webRoot, "server/media", name + ".mjs"));
  const root = path.resolve(o.out);
  await fs.mkdir(path.dirname(root), { recursive: true });
  await fs.mkdir(root, { mode: 0o700 }); // EEXIST: no reuse, cleanup, or overwriting prior artifacts.
  const raw = path.join(root, "raw");
  const builderPath = path.join(webRoot, "scripts/build-content-delivery.mjs");
  const corpusPath = path.join(webRoot, "server/ai-search/corpus.mjs");
  const { buildContentDelivery } = await import(
    pathToFileURL(builderPath).href
  );
  const { createSearchCorpus, CORPUS_FILE } = await import(
    pathToFileURL(corpusPath).href
  );
  assert.equal(typeof buildContentDelivery, "function");
  assert.equal(CORPUS_FILE, "search-text-v1.json");
  const built = await buildContentDelivery(catalog, raw);
  assert.equal(built.revision, revision, "Builder revision algorithm changed");
  assert.equal(revisionOf(catalog), revision, "Builder mutated catalogue");
  const index = await read(path.join(raw, "catalog-index.json"));
  const byWork = new Map();
  for (const i of catalog.images) {
    const list = byWork.get(i.artworkId) || [];
    list.push(i);
    byWork.set(i.artworkId, list);
  }
  const corpus = createSearchCorpus(catalog, revision);
  assert.equal(corpus.schemaVersion, 1);
  assert.equal(corpus.revision, revision);
  assert(Array.isArray(corpus.documents));
  const workIds = new Set(catalog.artworks.map((w) => w.id));
  assert.equal(
    new Set(corpus.documents.map((d) => d.id)).size,
    corpus.documents.length,
  );
  assert(
    corpus.documents.every((d) => workIds.has(d.id)),
    "Search corpus contains unknown works",
  );
  const compact = async (name, data) =>
    fs.writeFile(path.join(raw, name), JSON.stringify(data));
  await compact("catalog.json", catalog);
  await compact(CORPUS_FILE, corpus); // Older builders omit corpus; always generate from the matching data.
  await compact("image-manifest.json", {
    schemaVersion: 1,
    revision,
    relativePathsUse: "VITE_ASSET_BASE_URL",
    artworks: catalog.artworks.map((w) => ({
      artworkId: w.id,
      imageIds: (byWork.get(w.id) || []).map((i) => i.id),
    })),
    images: catalog.images,
  });
  const paths = [
    "catalog.json",
    "catalog-index.json",
    "image-manifest.json",
    CORPUS_FILE,
  ];
  for (const work of catalog.artworks) {
    const rel = `artwork-details/${revision}/${work.id}.json`;
    assert.deepEqual(
      await read(path.join(raw, rel)),
      { work, images: byWork.get(work.id) || [] },
      `Detail mismatch: ${work.id}`,
    );
    paths.push(rel);
  }
  const files = [];
  for (const rel of paths) {
    const bytes = await fs.readFile(path.join(raw, rel)),
      gz = gzipSync(bytes, { level: 9 });
    const target = path.join(root, "gzip", rel);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, gz);
    files.push({
      path: rel,
      sha256: sha(bytes),
      bytes: bytes.length,
      gzipBytes: gz.length,
      gzipMd5: crypto.createHash("md5").update(gz).digest("hex"),
    });
  }
  const pointer = {
    schemaVersion: 1,
    revision,
    index: `releases/${revision}/catalog-index.json`,
    catalog: `releases/${revision}/catalog.json`,
    images: `releases/${revision}/image-manifest.json`,
    indexSha256: files.find((f) => f.path === "catalog-index.json").sha256,
    artworkCount: catalog.artworks.length,
    imageCount: catalog.images.length,
  };
  const audit = inspect(
    catalog,
    s["topic-directory"],
    s["media-archive"],
    s["media-policy"],
    { index, pointer },
  );
  assert.equal(audit.errors.length, 0, audit.errors.slice(0, 12).join("\n"));
  // The private service consumes a flat snapshot. Never include this directory in the OSS upload.
  const local = path.join(root, "private");
  await fs.mkdir(local, { mode: 0o700 });
  for (const name of [
    "catalog",
    "catalog-index",
    "media-archive",
    "media-policy",
    "topic-directory",
  ]) {
    const file = name + ".json";
    await fs.copyFile(
      path.join(name.startsWith("catalog") ? raw : o.snapshot, file),
      path.join(local, file),
    );
  }
  await write(path.join(local, "current.json"), pointer);
  const media = await buildMedia(local, webRoot, local);
  await write(path.join(root, "current.json"), pointer);
  await write(path.join(root, "previous-current.json"), s.current);
  await write(path.join(root, "audit.json"), { ...report, prepared: audit });
  await write(path.join(root, "verification.json"), {
    preparedAt: new Date().toISOString(),
    previous: s.current.revision,
    revision,
    media,
    modules: {
      builderSha256: sha(await fs.readFile(builderPath)),
      corpusSha256: sha(await fs.readFile(corpusPath)),
    },
    files,
  });
  return {
    out: root,
    previous: s.current.revision,
    revision,
    artworks: catalog.artworks.length,
    images: catalog.images.length,
    files: files.length,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  process.umask(0o077);
  const o = args(process.argv.slice(2));
  if (o.command !== "prepare") {
    console.error(
      "Usage: prepare --snapshot DIR --catalog FILE --plan FILE --web-root DIR --out NEW_DIR",
    );
    process.exitCode = 1;
  } else
    prepare(o)
      .then((r) => console.log(JSON.stringify(r, null, 2)))
      .catch((e) => {
        console.error(e.message);
        process.exitCode = 1;
      });
}
