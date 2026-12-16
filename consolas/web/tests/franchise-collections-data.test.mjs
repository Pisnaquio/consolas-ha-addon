import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

/**
 * Integridad del catálogo editorial de franquicias, contra los archivos reales.
 *
 * El tracker resuelve cada lanzamiento contra una consola y, si tiene
 * `catalogRef`, contra un juego real del catálogo. Un id mal escrito no rompe
 * nada a la vista: la pieza aparece como «no la tenés» y, al marcarla, crea
 * una entrada manual en una consola que no existe. Por eso se valida acá,
 * para cada franquicia, y no a ojo.
 */

const readJson = async (relativePath) => JSON.parse(await readFile(new URL(relativePath, import.meta.url), "utf8"));

const catalog = await readJson("../data/franchise-collections.json");
const consoleIds = new Set(((await readJson("../data/consoles.json")).consolas || []).map((item) => item.id));
const gamesByConsole = (await readJson("../data/console-games.json")).byConsole || {};
const pageSource = await readFile(new URL("../franchise-collection.js", import.meta.url), "utf8");

function labelKeys(constName) {
  const match = pageSource.match(new RegExp(`const ${constName} = \\{([\\s\\S]*?)\\n  \\};`));
  assert.ok(match, `${constName} no está en franchise-collection.js`);
  return new Set([...match[1].matchAll(/^\s*"?([\w-]+)"?\s*:/gm)].map((item) => item[1]));
}

const RELEASE_TYPES = new Set(["original", "port", "remaster", "collection", "special-edition"]);
const RELEASE_STATUSES = new Set(["released", "announced", "discontinued"]);
const PHYSICAL_STATUSES = new Set(["available", "not-announced", "confirmed", "none"]);
const CODE_STATUSES = labelKeys("CODE_STATUS_LABELS");
const DELIVERY = labelKeys("DELIVERY_LABELS");
const CHECKLIST = labelKeys("CHECKLIST_LABELS");

for (const [franchiseId, franchise] of Object.entries(catalog.franchises || {})) {
  const workIds = new Set((franchise.works || []).map((work) => work.id));
  const releaseIds = new Set((franchise.releases || []).map((release) => release.id));
  const eraIds = new Set((franchise.eras || []).map((era) => era.id));

  test(`${franchiseId}: ids are unique within each list`, () => {
    for (const list of ["works", "releases", "editions", "hardware", "historical"]) {
      const ids = (franchise[list] || []).map((item) => item.id);
      assert.equal(new Set(ids).size, ids.length, `${list} con ids repetidos`);
    }
    assert.equal(franchise.id, franchiseId);
  });

  test(`${franchiseId}: every work belongs to a declared era`, () => {
    for (const work of franchise.works || []) {
      assert.ok(eraIds.has(work.era), `${work.id}: era ${work.era}`);
      if (work.originalPlatformId) assert.ok(consoleIds.has(work.originalPlatformId), `${work.id}: ${work.originalPlatformId}`);
    }
  });

  test(`${franchiseId}: every release points at real works, a real console and a real catalog game`, () => {
    for (const release of franchise.releases || []) {
      assert.ok(release.workIds?.length, `${release.id}: sin obras`);
      release.workIds.forEach((workId) => assert.ok(workIds.has(workId), `${release.id}: obra ${workId}`));
      assert.ok(consoleIds.has(release.platformId), `${release.id}: consola ${release.platformId}`);
      assert.ok(RELEASE_TYPES.has(release.releaseType), `${release.id}: releaseType ${release.releaseType}`);
      assert.ok(RELEASE_STATUSES.has(release.releaseStatus), `${release.id}: releaseStatus ${release.releaseStatus}`);
      assert.ok(PHYSICAL_STATUSES.has(release.physicalStatus), `${release.id}: physicalStatus ${release.physicalStatus}`);
      assert.ok(CODE_STATUSES.has(release.codeStatus), `${release.id}: codeStatus ${release.codeStatus}`);
      (release.deliveryByComponent || []).forEach((kind) => assert.ok(DELIVERY.has(kind), `${release.id}: entrega ${kind}`));
      if (release.catalogRef) {
        const games = gamesByConsole[release.catalogRef.consoleId]?.juegosCatalogo || [];
        assert.ok(
          games.some((game) => game.id === release.catalogRef.gameId),
          `${release.id}: catalogRef ${release.catalogRef.consoleId}/${release.catalogRef.gameId}`
        );
      }
    }
  });

  test(`${franchiseId}: every released work has exactly one primary physical target`, () => {
    for (const work of franchise.works || []) {
      if (work.workStatus !== "released") continue;
      const primaries = (franchise.releases || []).filter(
        (release) => release.isPrimaryPhysicalTarget && release.workIds.includes(work.id)
      );
      assert.equal(primaries.length, 1, `${work.id}: ${primaries.length} lanzamientos principales`);
    }
  });

  test(`${franchiseId}: editions hang from a real release and every checklist item has a label`, () => {
    for (const edition of franchise.editions || []) {
      assert.ok(releaseIds.has(edition.releaseId), `${edition.id}: releaseId ${edition.releaseId}`);
      (edition.completenessChecklist || []).forEach((key) => assert.ok(CHECKLIST.has(key), `${edition.id}: ${key}`));
    }
  });
}

test("the catalog carries God of War, Grand Theft Auto and Crash Bandicoot", () => {
  assert.ok(catalog.franchises["god-of-war"]);
  assert.ok(catalog.franchises["grand-theft-auto"]);
  assert.ok(catalog.franchises["crash-bandicoot"]);
});

test("every declared franchise cover exists in the repository", async () => {
  for (const franchise of Object.values(catalog.franchises || {})) {
    for (const release of franchise.releases || []) {
      if (!release.coverUrl?.startsWith("./")) continue;
      await access(new URL(`../${release.coverUrl.slice(2)}`, import.meta.url));
    }
  }
});
