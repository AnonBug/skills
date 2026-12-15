#!/usr/bin/env node
// Node >=22. Public HTTP reads and local files only. No credentials or OSS writes.
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
export const BASE = "https://assets.halfbvg.com/where-is-art/content/";
export const ID = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,199}$/;
export const TABLES = [
  "periods",
  "artists",
  "artworks",
  "images",
  "topics",
  "venues",
];
export const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
export const revisionOf = (d) =>
  sha("art-atlas-content-v1\n" + JSON.stringify(d)).slice(0, 20);
export const read = async (p) => JSON.parse(await fs.readFile(p, "utf8"));
export const write = async (p, d) =>
  fs.writeFile(p, JSON.stringify(d, null, 2) + "\n");
function ordered(v) {
  if (Array.isArray(v)) return v.map(ordered);
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, ordered(v[k])]),
    );
  return v;
}
const canonical = (v) => JSON.stringify(ordered(v)),
  same = (a, b) => canonical(a) === canonical(b);
const need = (ok, msg) => {
  if (!ok) throw Error(msg);
};
const safeResource = (u) =>
  typeof u === "string" &&
  !!u &&
  !/[\\\s]/.test(u) &&
  (/^(media|assets)\//.test(u) ||
    /^https:\/\/(assets\.halfbvg\.com|halfbvg-art-assets\.oss-cn-shanghai\.aliyuncs\.com)\/where-is-art\//.test(
      u,
    )) &&
  !/%2e|%2f|%5c/i.test(u) &&
  !u.split(/[/?#]/).includes("..");

export function inspect(c, d, a, p, { index, pointer } = {}) {
  const errors = [],
    warnings = [],
    maps = {},
    check = (ok, msg) => {
      if (!ok) errors.push(msg);
    };
  for (const k of [...TABLES, "holdings"])
    check(Array.isArray(c?.[k]), k + ": expected array");
  if (errors.length) return { errors, warnings };
  for (const k of TABLES) {
    maps[k] = new Map();
    for (const r of c[k]) {
      check(
        r && typeof r.id === "string" && ID.test(r.id),
        k + ": invalid ID " + r?.id,
      );
      if (!r || typeof r.id !== "string") continue;
      check(!maps[k].has(r.id), k + ": duplicate ID " + r.id);
      maps[k].set(r.id, r);
    }
  }
  for (const r of c.periods)
    check(
      ["china", "foreign"].includes(r?.category),
      "period category: " + r?.id,
    );
  for (const r of c.artists) {
    check(typeof r?.name === "string" && !!r.name, "artist name: " + r?.id);
    check(
      ["china", "foreign"].includes(r?.category),
      "artist category: " + r?.id,
    );
    if (r.directoryRegion !== undefined) {
      check(["china", "western", "japan", "russia"].includes(r.directoryRegion), "artist directoryRegion: " + r.id);
      check((r.category === "china") === (r.directoryRegion === "china"), "artist category/region mismatch: " + r.id);
    }
    check(maps.periods.has(r?.periodId), "artist period missing: " + r?.id);
  }
  for (const r of c.artworks) {
    check(
      typeof r?.title === "string" &&
        !!r.title &&
        Array.isArray(r.artistIds) &&
        r.artistIds.length > 0,
      "work title/artistIds: " + r?.id,
    );
    for (const id of Array.isArray(r?.artistIds) ? r.artistIds : [])
      check(maps.artists.has(id), "work artist missing: " + r.id + " -> " + id);
  }
  for (const r of c.topics) {
    check(
      typeof r?.title === "string" && Array.isArray(r.artworkIds),
      "topic shape: " + r?.id,
    );
    check(!/-\d{8}-batch-\d+$/.test(r?.id), "import batch in topics: " + r?.id);
    const ids = Array.isArray(r?.artworkIds) ? r.artworkIds : [];
    check(new Set(ids).size === ids.length, "topic duplicate work: " + r?.id);
    for (const id of ids)
      check(maps.artworks.has(id), "topic work missing: " + r.id + " -> " + id);
  }
  for (const r of c.holdings)
    check(
      maps.artworks.has(r?.artworkId) && maps.venues.has(r?.venueId),
      "holding missing work/venue: " + r?.artworkId + "/" + r?.venueId,
    );
  check(
    d?.schemaVersion === 1 && Array.isArray(d.topicIds),
    "topic-directory shape",
  );
  const topicIds = Array.isArray(d?.topicIds) ? d.topicIds : [];
  check(
    new Set(topicIds).size === topicIds.length,
    "topic-directory duplicates",
  );
  for (const id of topicIds)
    check(maps.topics.has(id), "topic-directory unknown topic: " + id);
  if (d?.topics !== undefined) {
    const object = value => value && typeof value === "object" && !Array.isArray(value);
    check(!!object(d.topics), "topic-directory metadata shape");
    for (const [id, settings] of object(d.topics) ? Object.entries(d.topics) : []) {
      const topic = maps.topics.get(id);
      check(!!topic, "topic-directory metadata unknown topic: " + id);
      check(!!object(settings), "topic-directory settings shape: " + id);
      if (!object(settings)) continue;
      if (settings.tags !== undefined)
        check(Array.isArray(settings.tags) && settings.tags.length <= 6 &&
          settings.tags.every(tag => typeof tag === "string" && tag.length > 0 && tag.length <= 16 && tag === tag.trim()) &&
          new Set(settings.tags).size === settings.tags.length, "topic-directory tags: " + id);
      if (settings.coverArtworkId !== undefined)
        check(typeof settings.coverArtworkId === "string" && (topic?.artworkIds || []).includes(settings.coverArtworkId), "topic-directory cover not in topic: " + id);
      if (settings.homeWeight !== undefined)
        check(Number.isFinite(settings.homeWeight) && settings.homeWeight >= 1 && settings.homeWeight <= 5, "topic-directory homeWeight: " + id);
      if (settings.homeHidden !== undefined)
        check(typeof settings.homeHidden === "boolean", "topic-directory homeHidden: " + id);
    }
  }
  check(
    a?.schemaVersion === 1 && Array.isArray(a.images),
    "media-archive shape",
  );
  const extra = Array.isArray(a?.images) ? a.images : [],
    archiveIds = new Set();
  for (const i of extra) {
    check(
      i && typeof i.id === "string" && ID.test(i.id) && !archiveIds.has(i.id),
      "archive invalid/duplicate ID: " + i?.id,
    );
    archiveIds.add(i?.id);
    if (!maps.artworks.has(i?.artworkId))
      warnings.push("archive image ignored (unknown work): " + i?.id);
    if (maps.images.has(i?.id))
      warnings.push("archive image shadowed by main catalogue: " + i?.id);
  }
  function image(i, supplemental = false) {
    if (!i) {
      check(false, "null image");
      return;
    }
    if (!supplemental)
      check(maps.artworks.has(i.artworkId), "image work missing: " + i.id);
    check(
      ["whole", "reference", "detail"].includes(i.role),
      "image role: " + i.id,
    );
    check(
      ["cleared", "review-required"].includes(i.publicationStatus),
      "unsupported image publicationStatus: " + i.id,
    );
    check(
      Number.isFinite(i.width) &&
        i.width > 0 &&
        Number.isFinite(i.height) &&
        i.height > 0,
      "image dimensions: " + i.id,
    );
    for (const k of ["thumbnail", "preview", "delivery"])
      check(safeResource(i[k]?.url), "image resource URL: " + i.id + "/" + k);
    check(
      ["image", "dzi"].includes(i.delivery?.kind),
      "image delivery kind: " + i.id,
    );
    if (!supplemental && ["whole", "reference"].includes(i.role))
      check(
        i.rights?.version === 1 &&
          typeof i.rights.display === "boolean" &&
          typeof i.rights.download === "boolean",
        "index would omit publicationStatus without rights: " + i.id,
      );
    if (i.rights?.download)
      check(
        i.publicationStatus === "cleared" &&
          i.rights.display === true &&
          !!i.sourceUrl &&
          !!i.credit &&
          !!i.licenseUrl,
        "download evidence incomplete: " + i.id,
      );
    if (i.sourceHash)
      check(
        /^[a-f0-9]{64}$/i.test(i.sourceHash),
        "sourceHash must be a full SHA-256: " + i.id,
      );
  }
  c.images.forEach((i) => image(i));
  extra.forEach((i) => image(i, true));
  check(
    p?.schemaVersion === 1 &&
      typeof p.revision === "string" &&
      ID.test(p.revision) &&
      Number.isFinite(Date.parse(p.updatedAt)) &&
      Array.isArray(p.entries),
    "media-policy shape",
  );
  const seen = new Set(),
    knownImages = new Set([...maps.images.keys(), ...archiveIds]);
  check(
    (p?.entries?.length ?? 0) <= 50000,
    "media-policy exceeds client entry limit",
  );
  for (const e of Array.isArray(p?.entries) ? p.entries : []) {
    const key = e?.scope + ":" + e?.id;
    check(
      ["artist", "work", "image"].includes(e?.scope) &&
        typeof e?.id === "string" &&
        ID.test(e.id) &&
        ["view_only", "hidden"].includes(e?.state) &&
        !seen.has(key),
      "media-policy invalid/duplicate entry: " + key,
    );
    seen.add(key);
    if (
      !(e?.scope === "artist"
        ? maps.artists.has(e.id)
        : e?.scope === "work"
          ? maps.artworks.has(e.id)
          : knownImages.has(e?.id))
    )
      warnings.push("policy target needs media-history verification: " + key);
  }
  if (pointer) {
    check(
      pointer.schemaVersion === 1 && /^[a-f0-9]{20}$/.test(pointer.revision),
      "current revision",
    );
    for (const [k, f] of Object.entries({
      index: "catalog-index.json",
      catalog: "catalog.json",
      images: "image-manifest.json",
    }))
      check(
        pointer[k] === `releases/${pointer.revision}/${f}`,
        "current path: " + k,
      );
    check(
      pointer.artworkCount === c.artworks.length &&
        pointer.imageCount === c.images.length,
      "pointer count mismatch",
    );
    if (revisionOf(c) !== pointer.revision)
      warnings.push(
        "catalog hash differs from current revision; retain actual pointer paths for old releases. New releases must use the agreed hash algorithm; verify search corpus availability.",
      );
  }
  if (index) {
    check(
      same(
        index.venues,
        c.venues.map(({ id, name, city, country, coordinates }) => ({
          id,
          name,
          city,
          country,
          coordinates,
        })),
      ),
      "index venue projection mismatch",
    );
    check(
      same(
        index.holdings,
        c.holdings.map(({ artworkId, venueId }) => ({ artworkId, venueId })),
      ),
      "index holdings projection mismatch",
    );
    check(
      index.detailBase === `artwork-details/${pointer?.revision}/`,
      "index detailBase mismatch",
    );
    for (const k of ["periods", "artists", "topics"])
      check(same(index[k], c[k]), "index/full catalogue differ: " + k);
    check(
      same(
        index.artworks,
        c.artworks.map(({ id, title, artistIds, imageStatus }) => ({
          id,
          title,
          artistIds,
          ...(imageStatus ? { imageStatus } : {}),
        })),
      ),
      "index artwork projection mismatch",
    );
    const expected = c.images.filter((i) =>
      ["whole", "reference"].includes(i.role),
    );
    check(
      Array.isArray(index.images) &&
        same(
          index.images.map((i) => i.id),
          expected.map((i) => i.id),
        ),
      "index images missing/extra/reordered",
    );
    const lookup = new Map(expected.map((i) => [i.id, i]));
    for (const i of index.images || []) {
      const full = lookup.get(i.id);
      check(
        full &&
          i.artworkId === full.artworkId &&
          i.role === full.role &&
          i.thumbnail?.url === full.thumbnail.url &&
          i.publicationStatus === full.publicationStatus &&
          same(i.rights, full.rights),
        "index image projection mismatch: " + i.id,
      );
    }
  }
  return {
    errors,
    warnings,
    counts: Object.fromEntries(
      [...TABLES, "holdings"].map((k) => [k, c[k].length]),
    ),
    directoryTopics: topicIds,
    supplementalImages: extra.length,
    policyEntries: seen.size,
  };
}

export function diffCatalog(before, after, plan = {}) {
  const errors = [],
    changes = {};
  for (const k of TABLES) {
    const old = new Map((before[k] || []).map((r) => [r.id, r])),
      next = new Map((after[k] || []).map((r) => [r.id, r]));
    const added = [...next.keys()].filter((id) => !old.has(id)),
      removed = [...old.keys()].filter((id) => !next.has(id)),
      modified = [...next.keys()].filter(
        (id) => old.has(id) && !same(old.get(id), next.get(id)),
      );
    changes[k] = { added, modified, removed };
    for (const id of [...added, ...modified])
      if (!(plan[k] || []).includes(id))
        errors.push("unplanned " + k + " change: " + id);
    for (const id of removed)
      if (!(plan.remove?.[k] || []).includes(id))
        errors.push("unplanned " + k + " removal: " + id);
    if (
      !same(
        [...old.keys()].filter((id) => next.has(id)),
        [...next.keys()].filter((id) => old.has(id)),
      ) &&
      !(plan.reorder || []).includes(k)
    )
      errors.push("unplanned " + k + " reorder");
  }
  const group = (rows) => {
    const map = new Map();
    for (const r of rows || []) {
      const list = map.get(r.artworkId) || [];
      list.push(canonical(r));
      map.set(r.artworkId, list);
    }
    for (const list of map.values()) list.sort();
    return map;
  };
  const a = group(before.holdings),
    b = group(after.holdings);
  changes.holdingWorks = [...new Set([...a.keys(), ...b.keys()])].filter(
    (id) => !same(a.get(id) || [], b.get(id) || []),
  );
  for (const id of changes.holdingWorks)
    if (!(plan.holdingWorks || []).includes(id))
      errors.push("unplanned holdings change: " + id);
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)]))
    if (
      ![...TABLES, "holdings", "version", "updatedAt"].includes(k) &&
      !same(before[k], after[k])
    )
      errors.push("unplanned top-level field: " + k);
  return { errors, changes };
}
export async function getDocument(url) {
  const r = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(60000),
  });
  if (!r.ok) throw Error(`${r.status}: ${url}`);
  const bytes = Buffer.from(await r.arrayBuffer());
  return {
    bytes,
    value: JSON.parse(bytes),
    metadata: {
      url,
      etag: r.headers.get("etag"),
      contentEncoding: r.headers.get("content-encoding"),
      cacheControl: r.headers.get("cache-control"),
      sha256: sha(bytes),
    },
  };
}
export async function loadSnapshot(dir) {
  return Object.fromEntries(
    await Promise.all(
      [
        "current",
        "catalog",
        "catalog-index",
        "topic-directory",
        "media-archive",
        "media-policy",
      ].map(async (n) => [n, await read(path.join(dir, n + ".json"))]),
    ),
  );
}
function baseUrl(v = BASE) {
  const u = new URL(v);
  need(
    u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash &&
      u.pathname.endsWith("/"),
    "base must be an HTTPS directory without credentials/query",
  );
  return u.href;
}
export async function assertCurrent(dir, base = BASE) {
  const old = await loadSnapshot(dir);
  for (const n of [
    "current",
    "topic-directory",
    "media-archive",
    "media-policy",
  ]) {
    const live = await getDocument(baseUrl(base) + n + ".json?v=" + Date.now());
    need(
      same(live.value, old[n]),
      n + " changed since snapshot; rebase before publication",
    );
  }
}
export function args(argv) {
  const [command, ...rest] = argv,
    o = { command };
  for (let i = 0; i < rest.length; i += 2) {
    need(
      /^--[a-z-]+$/.test(rest[i]) &&
        rest[i + 1] &&
        !rest[i + 1].startsWith("--"),
      "Expected --option value",
    );
    need(!(rest[i].slice(2) in o), "Duplicate option");
    o[rest[i].slice(2)] = rest[i + 1];
  }
  return o;
}
export function diffMutable(s, d, a, p, plan = {}) {
  const errors = [];
  if (
    !same(d, s["topic-directory"]) &&
    plan.directory !== true
  )
    errors.push("unplanned topic-directory change");
  for (const [kind, before, after, key] of [
    ["archive", s["media-archive"].images, a.images, (r) => r.id],
    [
      "policy",
      s["media-policy"].entries,
      p.entries,
      (r) => r.scope + ":" + r.id,
    ],
  ]) {
    const old = new Map((before || []).map((r) => [key(r), r]));
    const next = new Map((after || []).map((r) => [key(r), r]));
    for (const [id, row] of next)
      if (!same(row, old.get(id)) && !(plan[kind] || []).includes(id))
        errors.push("unplanned " + kind + " change: " + id);
    for (const id of old.keys())
      if (!next.has(id) && !(plan[kind + "Remove"] || []).includes(id))
        errors.push("unplanned " + kind + " removal: " + id);
  }
  if (
    !same(p.entries, s["media-policy"].entries) &&
    p.revision === s["media-policy"].revision
  )
    errors.push("policy entries changed without a new revision");
  return errors;
}
export async function checkSnapshot(o) {
  const s = await loadSnapshot(o.snapshot),
    c = o.catalog ? await read(o.catalog) : s.catalog,
    d = o.directory ? await read(o.directory) : s["topic-directory"],
    a = o.archive ? await read(o.archive) : s["media-archive"],
    p = o.policy ? await read(o.policy) : s["media-policy"],
    plan = o.plan ? await read(o.plan) : {};
  const report = inspect(
    c,
    d,
    a,
    p,
    o.catalog ? {} : { index: s["catalog-index"], pointer: s.current },
  );
  if (o.catalog) {
    const diff = diffCatalog(s.catalog, c, plan);
    report.errors.push(...diff.errors);
    report.changes = diff.changes;
  }
  report.errors.push(...diffMutable(s, d, a, p, plan));
  report.mutableChanges = ["directory", "archive", "policy"].filter(
    (k) => !!o[k],
  );
  report.baseRevision = s.current.revision;
  report.catalogHash = revisionOf(c);
  if (o.out) await write(o.out, report);
  return report;
}
export async function main(argv = process.argv.slice(2)) {
  const o = args(argv);
  const allowed = {
    snapshot: ["out", "base"],
    check: [
      "snapshot",
      "catalog",
      "plan",
      "directory",
      "archive",
      "policy",
      "out",
    ],
    recheck: ["snapshot", "base"],
  }[o.command];
  if (allowed)
    for (const k of Object.keys(o))
      need(k === "command" || allowed.includes(k), "Unknown option: --" + k);
  if (o.command === "snapshot") {
    need(o.out, "snapshot requires --out");
    try {
      need(
        (await fs.readdir(o.out)).length === 0,
        "snapshot directory must be empty",
      );
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    const base = baseUrl(o.base),
      first = await getDocument(base + "current.json?v=" + Date.now()),
      p = first.value;
    need(
      p.schemaVersion === 1 &&
        /^[a-f0-9]{20}$/.test(p.revision) &&
        p.index === `releases/${p.revision}/catalog-index.json` &&
        p.catalog === `releases/${p.revision}/catalog.json`,
      "Invalid current pointer",
    );
    const entries = await Promise.all(
      [
        ["catalog", p.catalog],
        ["catalog-index", p.index],
        ...["topic-directory", "media-archive", "media-policy"].map((n) => [
          n,
          n + ".json?v=" + Date.now(),
        ]),
      ].map(async ([n, key]) => [n, await getDocument(base + key)]),
    );
    const docs = Object.fromEntries([["current", first], ...entries]);
    need(
      sha(docs["catalog-index"].bytes) === p.indexSha256,
      "index SHA-256 mismatch",
    );
    for (const n of [
      "current",
      "topic-directory",
      "media-archive",
      "media-policy",
    ])
      need(
        same(
          docs[n].value,
          (await getDocument(base + n + ".json?v=" + Date.now())).value,
        ),
        n + " changed during snapshot; retry from a fresh baseline",
      );
    await fs.mkdir(o.out, { recursive: true });
    for (const [n, d] of Object.entries(docs))
      await fs.writeFile(path.join(o.out, n + ".json"), d.bytes);
    await write(path.join(o.out, "snapshot.json"), {
      capturedAt: new Date().toISOString(),
      base,
      documents: Object.fromEntries(
        Object.entries(docs).map(([n, d]) => [n, d.metadata]),
      ),
    });
    const r = await checkSnapshot({
      snapshot: o.out,
      out: path.join(o.out, "audit.json"),
    });
    console.log(
      JSON.stringify(
        {
          snapshot: o.out,
          revision: p.revision,
          counts: r.counts,
          errors: r.errors.length,
          warnings: r.warnings.length,
        },
        null,
        2,
      ),
    );
    if (r.errors.length) process.exitCode = 2;
  } else if (o.command === "check") {
    need(o.snapshot, "check requires --snapshot");
    const r = await checkSnapshot(o);
    console.log(
      JSON.stringify(
        {
          ...r,
          errors: r.errors.slice(0, 12),
          warnings: r.warnings.slice(0, 6),
          changes:
            r.changes &&
            Object.fromEntries(
              Object.entries(r.changes).map(([k, v]) => [
                k,
                Array.isArray(v)
                  ? v.length
                  : Object.fromEntries(
                      Object.entries(v).map(([x, ids]) => [x, ids.length]),
                    ),
              ]),
            ),
        },
        null,
        2,
      ),
    );
    if (r.errors.length) process.exitCode = 2;
  } else if (o.command === "recheck") {
    need(o.snapshot, "recheck requires --snapshot");
    await assertCurrent(o.snapshot, o.base);
    console.log(
      "Remote baseline unchanged at this read. This is not an atomic lock; keep one writer through activation.",
    );
  } else
    throw Error(
      "Usage: snapshot --out DIR | check --snapshot DIR [--catalog FILE --plan FILE --directory FILE --archive FILE --policy FILE --out REPORT] | recheck --snapshot DIR",
    );
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
)
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
