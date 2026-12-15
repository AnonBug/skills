import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import {
  inspect,
  diffCatalog,
  diffMutable,
  revisionOf,
  sha,
  write,
  read,
  checkSnapshot,
  assertCurrent,
} from "./oss-audit.mjs";
import { prepare } from "./prepare-release.mjs";

function fixture() {
  const catalog = {
    version: 1,
    updatedAt: "2026-12-06",
    periods: [{ id: "modern", category: "foreign" }],
    artists: [
      { id: "artist", name: "Artist", category: "foreign", periodId: "modern" },
    ],
    artworks: [
      {
        id: "painting",
        title: "Painting",
        artistIds: ["artist"],
        description: "A river landscape.",
      },
    ],
    images: [
      {
        id: "painting-whole",
        artworkId: "painting",
        role: "whole",
        width: 800,
        height: 600,
        publicationStatus: "review-required",
        rights: { version: 1, display: false, download: false },
        thumbnail: { url: "media/painting/hash/thumb.webp" },
        preview: { url: "media/painting/hash/preview.webp" },
        delivery: { kind: "image", url: "media/painting/hash/detail.jpg" },
      },
    ],
    topics: [
      { id: "landscapes", title: "Landscapes", artworkIds: ["painting"] },
    ],
    venues: [],
    holdings: [],
  };
  const revision = revisionOf(catalog),
    index = {
      ...catalog,
      detailBase: `artwork-details/${revision}/`,
      artworks: catalog.artworks.map(({ id, title, artistIds }) => ({
        id,
        title,
        artistIds,
      })),
    };
  return {
    catalog,
    "catalog-index": index,
    current: {
      schemaVersion: 1,
      revision,
      index: `releases/${revision}/catalog-index.json`,
      catalog: `releases/${revision}/catalog.json`,
      images: `releases/${revision}/image-manifest.json`,
      indexSha256: sha(JSON.stringify(index)),
      artworkCount: 1,
      imageCount: 1,
    },
    "topic-directory": { schemaVersion: 1, topicIds: ["landscapes"] },
    "media-archive": { schemaVersion: 1, images: [] },
    "media-policy": {
      schemaVersion: 1,
      revision: "policy-v1",
      updatedAt: "2026-12-06T00:00:00Z",
      entries: [],
    },
  };
}
function audit(s) {
  return inspect(
    s.catalog,
    s["topic-directory"],
    s["media-archive"],
    s["media-policy"],
    { index: s["catalog-index"], pointer: s.current },
  );
}
async function temporary(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "art-oss-test-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}
async function snapshot(dir, s) {
  await fs.mkdir(dir);
  for (const [k, v] of Object.entries(s))
    await write(path.join(dir, k + ".json"), v);
}

test("review-required art stays browse-only without forged clearance", () => {
  const s = fixture();
  assert.deepEqual(audit(s).errors, []);
  s.catalog.images[0].rights.download = true;
  assert(audit(s).errors.some((e) => e.includes("download evidence")));
});
test("dangling artist and directory references fail", () => {
  const s = fixture();
  s.catalog.artworks[0].artistIds = ["missing"];
  s["topic-directory"].topicIds = ["missing"];
  const r = audit(s);
  assert(r.errors.some((e) => e.includes("work artist missing")));
  assert(r.errors.some((e) => e.includes("unknown topic")));
});
test("supplemental images cannot silently replace a main image", () => {
  const s = fixture();
  s["media-archive"].images = [structuredClone(s.catalog.images[0])];
  const r = audit(s);
  assert.equal(r.errors.length, 0);
  assert(r.warnings.some((e) => e.includes("shadowed")));
});
test("topic metadata supports legacy directories and validates covers and tags", () => {
  const s = fixture();
  assert.deepEqual(audit(s).errors, []);
  s["topic-directory"].topics = { landscapes: { tags: ["风景"], coverArtworkId: "painting", homeWeight: 2, homeHidden: true } };
  assert.deepEqual(audit(s).errors, []);
  s["topic-directory"].topicIds = [];
  assert.deepEqual(audit(s).errors, []); // metadata does not grant visibility
  Object.assign(s["topic-directory"].topics.landscapes, { tags: ["风景", "风景"], coverArtworkId: "missing", homeWeight: 0, homeHidden: "true" });
  const errors = audit(s).errors;
  for (const field of ["tags", "cover not in topic", "homeWeight", "homeHidden"])
    assert(errors.some(error => error.includes(field)));
  s["topic-directory"].topics = { missing: null };
  assert(audit(s).errors.some(error => error.includes("metadata unknown topic")));
});
test("metadata-only topic changes require a directory plan", () => {
  const s = fixture();
  const d = { ...s["topic-directory"], topics: { landscapes: { tags: ["风景"] } } };
  assert(diffMutable(s, d, s["media-archive"], s["media-policy"]).includes("unplanned topic-directory change"));
  assert.deepEqual(diffMutable(s, d, s["media-archive"], s["media-policy"], { directory: true }), []);
});
test("index missing publicationStatus and wrong double-revision path fail", () => {
  const s = fixture();
  s["catalog-index"] = structuredClone(s["catalog-index"]);
  delete s["catalog-index"].images[0].publicationStatus;
  s["catalog-index"].detailBase = "artwork-details/";
  const r = audit(s);
  assert(r.errors.some((e) => e.includes("projection")));
  assert(r.errors.some((e) => e.includes("detailBase")));
});
test("stale source deletion cannot pass an unrelated addition plan", () => {
  const old = fixture().catalog,
    next = structuredClone(old);
  next.artworks = [];
  next.images = [];
  const r = diffCatalog(old, next, { artworks: ["new-work"] });
  assert(r.errors.some((e) => e.includes("artworks removal")));
  assert(r.errors.some((e) => e.includes("images removal")));
});
test("only planned modifications pass and reordered existing IDs need intent", () => {
  const old = fixture().catalog,
    next = structuredClone(old);
  next.artworks[0].title = "New title";
  assert.equal(
    diffCatalog(old, next, { artworks: ["painting"] }).errors.length,
    0,
  );
  old.artworks.push({ ...old.artworks[0], id: "second" });
  next.artworks = [...old.artworks].reverse();
  assert(diffCatalog(old, next, {}).errors.some((e) => e.includes("reorder")));
});
test("mutable merges reject unrelated removals and same-revision policy edits", () => {
  const s = fixture();
  s["media-policy"].entries = [
    { scope: "work", id: "painting", state: "view_only" },
  ];
  const p = { ...s["media-policy"], entries: [] };
  const errors = diffMutable(
    s,
    s["topic-directory"],
    s["media-archive"],
    p,
    {},
  );
  assert(errors.some((e) => e.includes("policy removal")));
  assert(errors.some((e) => e.includes("without a new revision")));
  p.revision = "policy-v2";
  assert.deepEqual(
    diffMutable(s, s["topic-directory"], s["media-archive"], p, {
      policyRemove: ["work:painting"],
    }),
    [],
  );
});
test("checkSnapshot audits mutable-only changes without permitting archive deletion", async (t) => {
  const dir = await temporary(t),
    s = fixture();
  s["media-archive"].images = [{ ...s.catalog.images[0], id: "extra" }];
  await snapshot(path.join(dir, "base"), s);
  await write(path.join(dir, "archive.json"), { schemaVersion: 1, images: [] });
  const r = await checkSnapshot({
    snapshot: path.join(dir, "base"),
    archive: path.join(dir, "archive.json"),
  });
  assert(r.errors.some((e) => e.includes("archive removal")));
});
test("activation recheck refuses a concurrent publication", async (t) => {
  const dir = await temporary(t),
    s = fixture();
  await snapshot(path.join(dir, "base"), s);
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  globalThis.fetch = async (url) =>
    new Response(
      JSON.stringify({ ...s.current, revision: "aaaaaaaaaaaaaaaaaaaa" }),
      { status: 200 },
    );
  await assert.rejects(
    assertCurrent(path.join(dir, "base")),
    /changed since snapshot/,
  );
});
test("prepare creates coherent gzip release and refuses existing output", async (t) => {
  const dir = await temporary(t),
    s = fixture(),
    base = path.join(dir, "baseline"),
    web = path.join(dir, "web");
  await snapshot(base, s);
  const c = structuredClone(s.catalog);
  c.artworks[0].title = "Updated painting";
  const rev = revisionOf(c);
  const index = {
    ...s["catalog-index"],
    detailBase: `artwork-details/${rev}/`,
    artworks: c.artworks.map(({ id, title, artistIds }) => ({
      id,
      title,
      artistIds,
    })),
  };
  await fs.mkdir(path.join(web, "scripts"), { recursive: true });
  await fs.mkdir(path.join(web, "server/ai-search"), { recursive: true });
  // A minimal trusted builder fixture: prepare verifies its output against the input.
  await fs.writeFile(
    path.join(web, "scripts/build-content-delivery.mjs"),
    `import fs from 'node:fs/promises';import path from 'node:path';export async function buildContentDelivery(data,root){await fs.mkdir(path.join(root,'artwork-details/${rev}'),{recursive:true});await fs.writeFile(path.join(root,'catalog-index.json'),JSON.stringify(${JSON.stringify(index)}));await fs.writeFile(path.join(root,'artwork-details/${rev}/painting.json'),JSON.stringify({work:data.artworks[0],images:data.images}));return {revision:'${rev}'};}`,
  );
  await fs.writeFile(
    path.join(web, "server/ai-search/corpus.mjs"),
    `export const CORPUS_FILE='search-text-v1.json';export function createSearchCorpus(data,revision){return {schemaVersion:1,revision,documents:data.artworks.map(w=>({id:w.id,passages:[{field:'description',text:w.description,sources:[]}]}))};}`,
  );
  await write(path.join(dir, "candidate.json"), c);
  await write(path.join(dir, "plan.json"), { artworks: ["painting"] });
  const o = {
    snapshot: base,
    catalog: path.join(dir, "candidate.json"),
    plan: path.join(dir, "plan.json"),
    "web-root": web,
    out: path.join(dir, "release"),
  };
  const result = await prepare(o);
  assert.equal(result.files, 5);
  const pointer = await read(path.join(o.out, "current.json")),
    v = await read(path.join(o.out, "verification.json"));
  assert.equal(pointer.revision, rev);
  assert.equal(pointer.artworkCount, 1);
  for (const f of v.files) {
    const gz = await fs.readFile(path.join(o.out, "gzip", f.path));
    assert.equal(gz.length, f.gzipBytes);
    assert.equal(sha(gunzipSync(gz)), f.sha256);
  }
  const detail = JSON.parse(
    gunzipSync(
      await fs.readFile(
        path.join(o.out, "gzip", `artwork-details/${rev}/painting.json`),
      ),
    ),
  );
  assert.equal(detail.images[0].publicationStatus, "review-required");
  assert.equal(detail.images[0].rights.download, false);
  await assert.rejects(prepare(o), /EEXIST/);
  await write(path.join(dir, "plan.json"), {});
  await assert.rejects(
    prepare({ ...o, out: path.join(dir, "bad-release") }),
    /unplanned/,
  );
  await assert.rejects(fs.stat(path.join(dir, "bad-release")), /ENOENT/);
});


test("artist directory regions are optional for old catalogues and compatible with legacy categories", () => {
  const s = fixture();
  assert.deepEqual(audit(s).errors, []);
  for (const region of ["western", "japan", "russia"]) {
    s.catalog.artists[0].directoryRegion = region;
    assert.deepEqual(audit(s).errors, []);
  }
  s.catalog.artists[0].directoryRegion = "asia";
  assert(audit(s).errors.some(e => e.includes("directoryRegion")));
  s.catalog.artists[0].directoryRegion = "china";
  assert(audit(s).errors.some(e => e.includes("category/region mismatch")));
});
