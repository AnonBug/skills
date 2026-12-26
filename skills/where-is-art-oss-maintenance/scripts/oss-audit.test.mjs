import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";
import {
  inspect,
  main,
  reader,
  resourceKey,
  diffCatalog,
  diffMutable,
  revisionOf,
  sha,
  write,
  read,
  checkSnapshot,
  assertCurrent,
} from "./oss-audit.mjs";
import { compareInventory } from "./media-inventory.mjs";
import { preflight } from "./media-check.mjs";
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
        delivery: {
          width: 800,
          height: 600,
          kind: "image",
          url: "media/painting/hash/detail.jpg",
        },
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
  const documents = {};
  for (const [k, v] of Object.entries(s)) {
    const bytes = JSON.stringify(v);
    await fs.writeFile(path.join(dir, k + ".json"), bytes);
    documents[k] = { sha256: sha(bytes) };
  }
  await write(path.join(dir, "snapshot.json"), {
    candidate: false,
    activeRevision: s.current.revision,
    documents,
  });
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
  s["topic-directory"].topics = {
    landscapes: {
      tags: ["风景"],
      coverArtworkId: "painting",
      homeWeight: 2,
      homeHidden: true,
    },
  };
  assert.deepEqual(audit(s).errors, []);
  s["topic-directory"].topicIds = [];
  assert.deepEqual(audit(s).errors, []); // metadata does not grant visibility
  Object.assign(s["topic-directory"].topics.landscapes, {
    tags: ["风景", "风景"],
    coverArtworkId: "missing",
    homeWeight: 0,
    homeHidden: "true",
  });
  const errors = audit(s).errors;
  for (const field of [
    "tags",
    "cover not in topic",
    "homeWeight",
    "homeHidden",
  ])
    assert(errors.some((error) => error.includes(field)));
  s["topic-directory"].topics = { missing: null };
  assert(
    audit(s).errors.some((error) => error.includes("metadata unknown topic")),
  );
});
test("metadata-only topic changes require a directory plan", () => {
  const s = fixture();
  const d = {
    ...s["topic-directory"],
    topics: { landscapes: { tags: ["风景"] } },
  };
  assert(
    diffMutable(s, d, s["media-archive"], s["media-policy"]).includes(
      "unplanned topic-directory change",
    ),
  );
  assert.deepEqual(
    diffMutable(s, d, s["media-archive"], s["media-policy"], {
      directory: true,
    }),
    [],
  );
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
  await assert.rejects(
    assertCurrent(path.join(dir, "base"), async () => ({
      bytes: Buffer.from("{}"),
    })),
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
  await assert.rejects(prepare(o), /server.*media.*catalog/);
  const media = path.join(web, "server/media");
  await fs.mkdir(media);
  await fs.writeFile(
    path.join(media, "catalog.mjs"),
    "export function build(){throw Error('bad input')} export function openCatalog(){}",
  );
  await fs.writeFile(
    path.join(media, "access.mjs"),
    "export const policy = doc => ({doc});",
  );
  await fs.writeFile(
    path.join(media, "mobile-catalog.mjs"),
    "export const mobileCatalog = ({pointer}) => ({ web: () => ({...pointer,artists:[{}]}), slice: () => ({...pointer,total:1}) });",
  );
  const failed = path.join(dir, "failed");
  await assert.rejects(prepare({ ...o, out: failed }), /bad input/);
  await assert.rejects(fs.stat(path.join(failed, "current.json")), /ENOENT/);
  // A separate fixture root avoids module caching across the two tests.
  const good = path.join(dir, "good");
  await fs.cp(web, good, { recursive: true });
  o["web-root"] = good;
  await fs.writeFile(
    path.join(good, "server/media/catalog.mjs"),
    "import fs from 'node:fs'; export function build(dir,out){fs.writeFileSync(out,'db');return {works:1,revision:'" +
      rev +
      "'}} export function openCatalog(){return {pointer:{revision:'" +
      rev +
      "'},get:k=>k==='archiveHash'?'" +
      sha(JSON.stringify(s["media-archive"])) +
      "':{},close(){}}}",
  );
  const result = await prepare(o);
  assert.equal(
    (await read(path.join(o.out, "private/media-check.json"))).revision,
    rev,
  );
  await assert.rejects(fs.stat(path.join(o.out, "gzip/catalog.db")), /ENOENT/);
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
    assert.deepEqual(
      inspect(
        s.catalog,
        s["topic-directory"],
        s["media-archive"],
        s["media-policy"],
      ).errors,
      [],
    );
  }
  s.catalog.artists[0].directoryRegion = "asia";
  assert(audit(s).errors.some((e) => e.includes("directoryRegion")));
  s.catalog.artists[0].directoryRegion = "china";
  assert(audit(s).errors.some((e) => e.includes("category/region mismatch")));
});

test("private snapshot supports gzip and decoded bytes, pins live state, isolates inactive releases", async (t) => {
  const tmp = await temporary(t),
    root = path.join(tmp, "content"),
    s = fixture();
  await fs.mkdir(root);
  for (const k of [
    "current",
    "media-archive",
    "media-policy",
    "topic-directory",
  ])
    await write(path.join(root, k + ".json"), s[k]);
  async function release(doc) {
    const dir = path.join(root, "releases", doc.current.revision);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, "catalog.json"),
      gzipSync(JSON.stringify(doc.catalog)),
    );
    await fs.writeFile(
      path.join(dir, "catalog-index.json"),
      JSON.stringify(doc["catalog-index"]),
    );
  }
  await release(s);
  const base = path.join(tmp, "base"),
    opts = ["snapshot", "--source", root, "--out"];
  await main([...opts, base]);
  const get = reader({ source: root });
  await assertCurrent(base, get);
  await assert.rejects(main([...opts, base]), /must be empty/);
  await assert.rejects(get("../current.json"), /Unexpected/);
  await assert.rejects(get("releases/abcd/secret.json"), /Unexpected/);
  await assert.rejects(
    main(["recheck", "--source", root, "--snapshot", base]),
    /Unknown/,
  );
  await assert.rejects(
    main(["snapshot", "--base", "https://example.com/"]),
    /Unknown/,
  );
  assert.throws(() => reader({ endpoint: "invalid" }));
  const next = fixture();
  next.catalog.artworks[0].title = "Alternate";
  next["catalog-index"].artworks[0].title = "Alternate";
  next.current.revision = revisionOf(next.catalog);
  next["catalog-index"].detailBase =
    "artwork-details/" + next.current.revision + "/";
  await release(next);
  const out = path.join(tmp, "candidate");
  await main([...opts, out, "--release", next.current.revision]);
  const meta = await read(path.join(out, "snapshot.json"));
  assert(meta.candidate && meta.documents.current.synthetic);
  assert.equal(meta.activeRevision, s.current.revision);
  await assert.rejects(assertCurrent(out, get), /candidate/);
  await assert.rejects(
    prepare({
      snapshot: out,
      catalog: "unused",
      plan: "unused",
      "web-root": root,
      out: "unused",
    }),
    /synthetic/,
  );
  await fs.appendFile(path.join(base, "catalog-index.json"), "\n");
  assert(
    (await checkSnapshot({ snapshot: base })).errors.some((e) =>
      e.includes("SHA-256"),
    ),
  );
  await assert.rejects(
    preflight({
      snapshot: base,
      "web-root": root,
      out: path.join(tmp, "check"),
    }),
    /SHA-256/,
  );
  await fs.appendFile(path.join(root, "media-policy.json"), "\n");
  await assert.rejects(assertCurrent(base, get), /media-policy changed/);
});

test("rejects virtual paths, malformed physical resources and inconsistent delivery geometry", () => {
  for (const bad of [
    "media/ref/a/b/thumb.webp",
    "media/x/../y.jpg",
    "media/x/%2e.jpg",
    "assets/other.jpg",
    "media/a.jpg?signature=x",
    "media/t/a.svg",
    "https://example.com/media/t.jpg",
  ])
    assert.equal(resourceKey(bad), null);
  assert.equal(
    resourceKey("https://assets.halfbvg.com/where-is-art/media/x/y.jpg"),
    "media/x/y.jpg",
  );
  const s = fixture(),
    i = s.catalog.images[0];
  i.thumbnail.url = "media/a/b/thumb.jpg";
  i.preview.url = "media/a/b/preview.jpg";
  i.delivery.url = "media/a/b/original.jpg";
  const r = inspect(
    s.catalog,
    s["topic-directory"],
    s["media-archive"],
    s["media-policy"],
  );
  assert.deepEqual(r.errors, []);
  assert(r.warnings.some((e) => e.includes("thumb.jpg")));
  i.delivery.kind = "dzi";
  i.delivery.height = 123;
  i.thumbnail.url = "media/a/b/fake.jpg";
  const bad = audit(s).errors;
  for (const part of ["dimensions", "kind", "filename", "catalog hash"])
    assert(bad.some((e) => e.includes(part)));
});

test("prefix inventory distinguishes missing, unreferenced and wrong sizes, rejects truncated output", () => {
  const s = fixture(),
    prefix = "media/painting/",
    i = s.catalog.images[0];
  i.thumbnail.bytes = 12;
  i.preview.bytes = 50;
  const ls = [
    ["hash/", 0],
    ["hash/thumb.webp", 9],
    ["hash/preview.webp", 50],
    ["hash/stray.jpg", 10],
  ]
    .map(
      ([k, n]) =>
        "2026-12-26 10:00:00 +0800 CST " +
        n +
        " Standard ETag oss://halfbvg-art-assets/where-is-art/" +
        prefix +
        k,
    )
    .join("\n");
  const run = (body) =>
    compareInventory(s.catalog, s["media-archive"], prefix, body);
  assert.throws(() => run(ls), /Incomplete/);
  assert.throws(() => run(ls + "\nObject Number is: 9"), /Incomplete/);
  const r = run(ls + "\nObject Number is: 4\n");
  assert.deepEqual(r.unreferenced, ["media/painting/hash/stray.jpg"]);
  assert.deepEqual(r.missing, ["media/painting/hash/detail.jpg"]);
  assert.equal(r.mismatch[0].part, "thumbnail");
  assert.equal(r.files, 3);
});
