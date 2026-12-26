#!/usr/bin/env node
// Private local build and client projections. No uploads, no server start.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { args, checkSnapshot, read, sha, write, ID } from "./oss-audit.mjs";

const moduleURL = (web, name) =>
  pathToFileURL(path.resolve(web, "server/media", name + ".mjs")).href;

export async function buildMedia(snapshot, web, out, work) {
  const pointer = await read(path.join(snapshot, "current.json"));
  const archive = await read(path.join(snapshot, "media-archive.json"));
  const archiveHash = sha(JSON.stringify(archive));
  const { build, openCatalog } = await import(moduleURL(web, "catalog"));
  const { policy } = await import(moduleURL(web, "access"));
  const { mobileCatalog } = await import(moduleURL(web, "mobile-catalog"));
  const rules = policy(await read(path.join(snapshot, "media-policy.json")));
  const file = path.join(out, "catalog.db");
  let result;
  try {
    result = build(snapshot, file);
  } catch (e) {
    throw Error(
      "server/media/catalog.mjs rejected this snapshot. Check thumbnail/preview names (thumb.jpg needs explicit support), dimensions, duplicate keys and DZI. " +
        e.message.slice(0, 260),
    );
  }
  assert.equal(result.revision, pointer.revision);
  assert.equal(result.works, pointer.artworkCount);
  const db = openCatalog(file);
  try {
    const directory = db.get("topics");
    assert.equal(db.pointer.revision, pointer.revision);
    assert.equal(db.get("archiveHash"), archiveHash, "wrong archive");
    const views = mobileCatalog(db);
    const webNav = views.web("navigation", directory, rules);
    const home = views.slice("home", directory);
    assert.equal(webNav.revision, pointer.revision);
    assert.equal(home.revision, pointer.revision);
    assert.equal(home.total, result.works);
    const report = {
      ...result,
      archiveHash,
      policy: rules.doc.revision,
      webArtists: webNav.artists.length,
      miniWorks: home.total,
      builderSha256: sha(
        await fs.readFile(path.resolve(web, "server/media/catalog.mjs")),
      ),
    };
    if (work) {
      const ids = work.split(",");
      assert(
        ids.length <= 16 &&
          ids.every((id) => ID.test(id)) &&
          new Set(ids).size === ids.length,
        "Use 1–16 unique work IDs",
      );
      const webRows = views.web("works", directory, rules, ids);
      const miniRows = views.slice("works/" + work, directory);
      const contains = (rows, id) => rows.artworks.some((w) => w.id === id);
      report.lookup = ids.map((id) => {
        const images = (db.get("d:" + id)?.images || []).filter(
          (i) => i.role !== "detail",
        );
        const visible = images.filter(
          (i) => rules.state(db.get("i:" + i.id)) !== "hidden",
        );
        return {
          id,
          web: contains(webRows, id),
          mini: contains(miniRows, id),
          frames: images.length,
          visible: visible.length,
        };
      });
    }
    await write(path.join(out, "media-check.json"), report);
    if (report.lookup)
      assert(
        report.lookup.every((r) => r.web && r.mini && r.visible),
        "Expected visible work absent or hidden. Inspect media-check.json and policy. Do not override restrictions.",
      );
    return report;
  } finally {
    db.close();
  }
}

export async function preflight(o) {
  for (const name of ["snapshot", "web-root", "out"])
    assert(o[name], "Missing --" + name);
  for (const k of Object.keys(o))
    assert(
      [
        "command",
        "snapshot",
        "web-root",
        "out",
        "work",
        "archive",
        "plan",
      ].includes(k),
      "Unknown option: " + k,
    );
  if (o.archive) assert(o.plan, "An archive change needs --plan");
  const audit = await checkSnapshot({
    snapshot: o.snapshot,
    archive: o.archive,
    plan: o.plan,
  });
  assert(!audit.errors.length, audit.errors.slice(0, 6).join("\n"));
  await fs.mkdir(path.dirname(path.resolve(o.out)), { recursive: true });
  await fs.mkdir(o.out, { mode: 0o700 });
  let source = o.snapshot;
  if (o.archive) {
    source = path.join(o.out, "input");
    await fs.mkdir(source);
    for (const name of [
      "catalog",
      "catalog-index",
      "current",
      "media-archive",
      "media-policy",
      "topic-directory",
    ]) {
      const file = name + ".json";
      await fs.copyFile(
        name === "media-archive" ? o.archive : path.join(o.snapshot, file),
        path.join(source, file),
      );
    }
  }
  return buildMedia(source, o["web-root"], o.out, o.work);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  process.umask(0o077);
  preflight(args(["check", ...process.argv.slice(2)]))
    .then((r) => console.log(JSON.stringify(r, null, 2)))
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
}
