(() => {
  /**
   * Nacho's Wishlist — capa central de datos.
   *
   * Un deseo es una decisión del dueño, no una recomendación: «International
   * Superstar Soccer Deluxe», «todos los Donkey Kong de Super Nintendo», «la
   * colección de God of War». Por eso no se infiere de `loQuiero` (que la
   * calibración del radar usó para marcar el top de cada consola) ni de
   * ningún ranking: existe sólo si el dueño lo agregó.
   *
   * Tres formas de deseo:
   * - `games`: uno o más juegos con nombre propio. Cada juego es una
   *   referencia `{ consoleId, gameId }` al juego real (de catálogo o manual):
   *   si ya lo tenés se lee del estado real, nunca de una copia.
   * - `franchise`: una colección temática entera. Las piezas son los
   *   lanzamientos físicos principales del tracker de franquicias, y el
   *   progreso es su «estantería física».
   * - `hardware`: una consola, un control o un accesorio puntual (una
   *   Dreamcast, una N64 Jungle Green, un WaveBird). No es una consola de la
   *   colección ni un juego del catálogo: es una pieza con nombre, link,
   *   rango de precio y estado preferido, para que quien quiera regalar algo
   *   sepa qué buscar. Se cumple con «Ya lo tengo», que guarda la fecha.
   *
   * Cualquier deseo puede quedar reservado (`reservation`): alguien avisó que
   * lo regala. La página lo esconde por defecto, para no arruinar la sorpresa,
   * y el sorteo de «Elegime un regalo» nunca lo elige.
   *
   * Lo que se persiste es sólo la lista de deseos, por
   * `CollectionRepository.persistPersonalWish`. Nada de esta capa escribe
   * `loQuiero` ni `keepInWishlist`.
   */

  const CONSOLES_URL = "./data/consoles.json";
  const GAMES_URL = "./data/console-games.json";
  const FRANCHISES_URL = "./data/franchise-collections.json";
  const FALLBACK_COVER = "./assets/photos/game-placeholder.svg";
  const WISH_KINDS = ["games", "franchise", "hardware"];
  const HARDWARE_TYPES = ["console", "controller", "accessory"];
  const HARDWARE_TYPE_LABELS = { console: "Consola", controller: "Control", accessory: "Accesorio" };
  // El dueño prefiere completo en caja, pero sin pagar cualquier cosa por la
  // caja: por eso el estado por defecto es «CIB preferido, suelta vale».
  const HARDWARE_CONDITIONS = ["cib-preferred", "loose-ok", "cib-only"];
  const HARDWARE_CONDITION_LABELS = {
    "cib-preferred": "Completa en caja si el precio da; suelta funcionando también vale",
    "loose-ok": "Suelta y funcionando alcanza",
    "cib-only": "Tiene que venir completa en caja"
  };
  // Tramos de presupuesto para regalar, sobre el precio típico en dólares.
  const BUDGET_TIERS = [
    { id: "low", label: "Accesible", detail: "hasta USD 50", max: 50 },
    { id: "mid", label: "Medio", detail: "USD 50 a 150", max: 150 },
    { id: "high", label: "Regalo importante", detail: "más de USD 150", max: Infinity },
    { id: "unknown", label: "Sin precio de referencia", detail: "", max: null }
  ];
  const MAX_HARDWARE_LINKS = 4;

  function repo() {
    const value = window.CollectionRepository;
    if (!value) throw new Error("CollectionRepository no está disponible.");
    return value;
  }

  // --- Lectura pura (sin fetch, testeable con fixtures) ----------------------

  function itemKey(item) {
    return `${item?.consoleId || ""}/${item?.gameId || ""}`;
  }

  /** Normaliza un deseo leído del estado: nunca confía en la forma persistida. */
  function normalizeWish(raw = {}, id = raw?.id) {
    const kind = WISH_KINDS.includes(raw?.kind) ? raw.kind : "games";
    const seen = new Set();
    const items = (Array.isArray(raw?.items) ? raw.items : [])
      .filter((item) => item && item.consoleId && item.gameId)
      .map((item) => ({ consoleId: String(item.consoleId), gameId: String(item.gameId) }))
      .filter((item) => {
        const key = itemKey(item);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    return {
      id: String(id || ""),
      title: String(raw?.title || "").trim(),
      kind,
      items: kind === "games" ? items : [],
      franchiseId: kind === "franchise" ? String(raw?.franchiseId || "") : "",
      hardware: kind === "hardware" ? normalizeHardware(raw?.hardware) : null,
      reservation: normalizeReservation(raw?.reservation),
      note: String(raw?.note || "").trim(),
      createdAt: raw?.createdAt || "",
      updatedAt: raw?.updatedAt || ""
    };
  }

  const shortText = (value, max) => String(value ?? "").trim().slice(0, max);

  /**
   * Sólo links http(s) sin credenciales: el deseo se muestra como link
   * clickeable y lo lee otro agente, así que nada de `javascript:` ni
   * `usuario:clave@`.
   */
  function cleanUrl(value) {
    const text = String(value ?? "").trim();
    if (!/^https?:\/\/[^\s/?#]+[^\s]*$/i.test(text)) return "";
    const authority = text.replace(/^https?:\/\//i, "").split(/[/?#]/)[0];
    return authority.includes("@") ? "" : text;
  }

  /** Una imagen puede ser un link http(s) o una ruta propia de la app (`./assets/…`, `./api/media/…`). */
  function cleanImageUrl(value) {
    const text = String(value ?? "").trim();
    if (/^\.\/(assets|api\/media)\/[^\s]+$/.test(text) && !text.includes("..")) return text;
    return cleanUrl(text);
  }

  function cleanPrice(value) {
    if (value === null || value === undefined || value === "") return null;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? Math.round(number * 100) / 100 : null;
  }

  function normalizeHardware(raw = {}) {
    let priceLow = cleanPrice(raw?.priceLow);
    let priceHigh = cleanPrice(raw?.priceHigh);
    if (priceLow != null && priceHigh != null && priceLow > priceHigh) [priceLow, priceHigh] = [priceHigh, priceLow];
    const links = (Array.isArray(raw?.links) ? raw.links : [])
      .map((link) => ({ label: shortText(link?.label, 60), url: cleanUrl(link?.url) }))
      .filter((link) => link.url)
      .slice(0, MAX_HARDWARE_LINKS);
    return {
      type: HARDWARE_TYPES.includes(raw?.type) ? raw.type : "console",
      consoleId: shortText(raw?.consoleId, 60),
      platform: shortText(raw?.platform, 80),
      edition: shortText(raw?.edition, 120),
      condition: HARDWARE_CONDITIONS.includes(raw?.condition) ? raw.condition : "cib-preferred",
      priceLow,
      priceHigh,
      priceNote: shortText(raw?.priceNote, 240),
      imageUrl: cleanImageUrl(raw?.imageUrl),
      links,
      acquiredAt: raw?.acquiredAt ? String(raw.acquiredAt) : ""
    };
  }

  /** Una reserva sin nombre no dice nada: se descarta. */
  function normalizeReservation(raw) {
    const by = shortText(raw?.by, 60);
    if (!by) return null;
    return { by, at: raw?.at ? String(raw.at) : "", note: shortText(raw?.note, 240) };
  }

  /** El precio típico de un rango: el del medio si hay, si no el promedio de las puntas. */
  function typicalPrice(range) {
    const low = cleanPrice(range?.low);
    const high = cleanPrice(range?.high);
    const mid = cleanPrice(range?.mid);
    return mid ?? (low != null && high != null ? (low + high) / 2 : low ?? high);
  }

  /** El precio típico decide el tramo: el del medio si hay rango. */
  function budgetTier(range) {
    const typical = typicalPrice(range);
    if (typical == null) return BUDGET_TIERS.find((tier) => tier.id === "unknown");
    return BUDGET_TIERS.find((tier) => tier.max != null && typical <= tier.max);
  }

  function annotateHardwareEntry(wish, { consolesById }) {
    const hardware = wish.hardware || normalizeHardware();
    const consoleEntry = hardware.consoleId ? consolesById?.[hardware.consoleId] : null;
    const priceRange =
      hardware.priceLow == null && hardware.priceHigh == null ? null : { low: hardware.priceLow, mid: null, high: hardware.priceHigh };
    const owned = Boolean(hardware.acquiredAt);
    return {
      key: `hardware/${wish.id}`,
      source: "hardware",
      consoleId: hardware.consoleId,
      exists: true,
      title: wish.title,
      platform: hardware.platform || consoleEntry?.nombre || "",
      // La foto de la consola del catálogo sólo sirve para la consola común:
      // una N64 Jungle Green o un control con la foto de la consola gris
      // mostrarían otra cosa. Mejor el placeholder que una foto equivocada.
      coverUrl: hardware.imageUrl || (hardware.type === "console" && !hardware.edition ? consoleEntry?.fotos?.[0] : "") || FALLBACK_COVER,
      priceRange,
      hardwareType: hardware.type,
      hardwareTypeLabel: HARDWARE_TYPE_LABELS[hardware.type],
      edition: hardware.edition,
      condition: hardware.condition,
      conditionLabel: HARDWARE_CONDITION_LABELS[hardware.condition],
      priceNote: hardware.priceNote,
      links: hardware.links,
      acquiredAt: hardware.acquiredAt,
      ownershipType: owned ? "physical" : "none",
      owned
    };
  }

  function platformName(consolesById, consoleId) {
    return consolesById?.[consoleId]?.nombre || consoleId || "Sin consola";
  }

  function findGame(gamesByConsole, consoleId, gameId) {
    return (gamesByConsole?.[consoleId] || []).find((game) => String(game?.id) === String(gameId)) || null;
  }

  function gameCover(game) {
    return game?.coverImage || game?.coverUrl || FALLBACK_COVER;
  }

  function annotateGameItem(item, { gamesByConsole, consolesById }) {
    const game = findGame(gamesByConsole, item.consoleId, item.gameId);
    const ownershipType = game ? repo().normalizeOwnershipType(game.ownershipType, game.loTengo) : "none";
    const hasReproduction = (ownershipType === "physical" || ownershipType === "both") && game?.authenticityStatus === "reproduction";
    return {
      key: itemKey(item),
      source: "game",
      consoleId: item.consoleId,
      gameId: item.gameId,
      exists: Boolean(game),
      title: game?.nombre || item.gameId,
      platform: platformName(consolesById, item.consoleId),
      coverUrl: gameCover(game),
      priceRange: game?.priceRange || null,
      ownershipType,
      hasReproduction,
      owned: ownershipType !== "none" && !hasReproduction
    };
  }

  /**
   * Una colección temática se desea como estantería: las piezas son los
   * lanzamientos físicos principales, y una ya tenida en digital todavía
   * falta. Es el mismo número que «En la estantería» del tracker.
   */
  function annotateFranchiseItems(franchiseModel, { consolesById }) {
    return (franchiseModel?.releases || [])
      .filter((release) => release.isPrimaryPhysicalTarget)
      .map((release) => ({
        key: `franchise/${release.id}`,
        source: "franchise",
        consoleId: release.platformId,
        // El juego de catálogo detrás del lanzamiento: es lo que el radar
        // reconoce como entidad, igual que en un deseo de juegos.
        gameId: release.catalogRef?.gameId || release.id,
        releaseId: release.id,
        exists: true,
        title: release.title,
        platform: platformName(consolesById, release.platformId),
        coverUrl: release.coverUrl || FALLBACK_COVER,
        priceRange: release.priceRange || null,
        ownershipType: release.ownershipType || "none",
        owned: release.isOwnedPhysical === true
      }));
  }

  function annotateWish(rawWish, context) {
    const wish = normalizeWish(rawWish);
    const franchiseModel = wish.kind === "franchise" ? context.franchiseModels?.[wish.franchiseId] || null : null;
    const entries =
      wish.kind === "franchise"
        ? annotateFranchiseItems(franchiseModel, context)
        : wish.kind === "hardware"
          ? [annotateHardwareEntry(wish, context)]
          : wish.items.map((item) => annotateGameItem(item, context));
    const owned = entries.filter((entry) => entry.owned).length;
    return {
      ...wish,
      reserved: Boolean(wish.reservation),
      tier: wish.kind === "hardware" ? budgetTier(entries[0]?.priceRange) : null,
      title: wish.title || franchiseModel?.franchise?.name || entries[0]?.title || "Deseo sin nombre",
      franchiseName: franchiseModel?.franchise?.name || "",
      entries,
      missing: entries.filter((entry) => !entry.owned),
      owned,
      total: entries.length,
      fulfilled: entries.length > 0 && owned === entries.length
    };
  }

  /** Pendientes primero; dentro de cada grupo, el deseo más viejo arriba. */
  function compareWishes(a, b) {
    if (a.fulfilled !== b.fulfilled) return a.fulfilled ? 1 : -1;
    return String(a.createdAt).localeCompare(String(b.createdAt)) || a.title.localeCompare(b.title);
  }

  function composeModel({ wishesById = {}, gamesByConsole = {}, consolesById = {}, franchiseModels = {} }) {
    const context = { gamesByConsole, consolesById, franchiseModels };
    const wishes = Object.entries(wishesById || {})
      .map(([id, wish]) => annotateWish({ ...wish, id }, context))
      .sort(compareWishes);
    const pending = wishes.filter((wish) => !wish.fulfilled);
    return {
      wishes,
      totals: {
        wishes: wishes.length,
        pending: pending.length,
        fulfilled: wishes.length - pending.length,
        missingPieces: pending.reduce((total, wish) => total + wish.missing.length, 0),
        reserved: pending.filter((wish) => wish.reserved).length
      }
    };
  }

  /**
   * Las consolas y controles agrupados por tramo de presupuesto, del más
   * accesible al regalo importante; dentro de cada tramo, el más barato arriba.
   */
  function groupHardwareByTier(wishes = []) {
    const typical = (wish) => {
      const range = wish.entries?.[0]?.priceRange;
      return range ? (range.low ?? range.high ?? Infinity) : Infinity;
    };
    return BUDGET_TIERS.map((tier) => ({
      ...tier,
      wishes: wishes
        .filter((wish) => wish.kind === "hardware" && wish.tier?.id === tier.id)
        .sort((a, b) => typical(a) - typical(b) || a.title.localeCompare(b.title))
    })).filter((group) => group.wishes.length);
  }

  /**
   * Las secciones de la página. Sin separar, juegos, colecciones, consolas y
   * controles quedaban en una sola tira larga y había que scrollear todo para
   * encontrar algo.
   */
  const WISH_SECTIONS = [
    { id: "games", label: "Juegos", unit: ["juego", "juegos"] },
    { id: "collections", label: "Colecciones", unit: ["pieza", "piezas"] },
    { id: "consoles", label: "Consolas", unit: ["consola", "consolas"] },
    { id: "accessories", label: "Controles y accesorios", unit: ["cosa", "cosas"] }
  ];

  function wishSectionId(wish) {
    if (wish?.kind === "franchise") return "collections";
    if (wish?.kind === "hardware") return normalizeHardware(wish.hardware).type === "console" ? "consoles" : "accessories";
    return "games";
  }

  function groupWishesBySection(wishes = []) {
    return WISH_SECTIONS.map((section) => ({
      ...section,
      wishes: wishes.filter((wish) => wishSectionId(wish) === section.id)
    }));
  }

  /**
   * Cuánto sale, más o menos, lo que falta de un deseo: la suma de los precios
   * típicos. `priced` dice cuántas piezas tenían precio, para no presentar una
   * suma parcial como si fuera el total.
   */
  function missingCost(wish) {
    const prices = (wish?.missing || []).map((entry) => typicalPrice(entry.priceRange)).filter((price) => price != null);
    return {
      total: Math.round(prices.reduce((sum, price) => sum + price, 0)),
      priced: prices.length,
      missing: (wish?.missing || []).length
    };
  }

  /**
   * Busca juegos reales para agregar a un deseo. Cada palabra tiene que
   * aparecer en el nombre del juego o de su consola, así «donkey snes» o
   * «pokemon game boy color» encuentran lo que se espera.
   */
  function searchGames(query, { gamesByConsole = {}, consolesById = {} } = {}, { limit = 40 } = {}) {
    const tokens = repo().normalizeSlug(query).split(" ").filter(Boolean);
    if (!tokens.length) return [];
    const results = [];
    Object.entries(gamesByConsole).forEach(([consoleId, games]) => {
      const platform = platformName(consolesById, consoleId);
      (games || []).forEach((game) => {
        if (!game?.id || repo().isNonGameEntry(game)) return;
        const haystack = repo().normalizeSlug(`${game.nombre || game.id} ${platform} ${consoleId}`);
        if (!tokens.every((token) => haystack.includes(token))) return;
        results.push(annotateGameItem({ consoleId, gameId: String(game.id) }, { gamesByConsole, consolesById }));
      });
    });
    return results
      .sort((a, b) => a.platform.localeCompare(b.platform) || a.title.localeCompare(b.title))
      .slice(0, limit);
  }

  /** Para el día que no sabés qué regalarte: una pieza que falta, al azar. */
  function pickSurprise(model, random = Math.random) {
    // Lo reservado ya tiene quien lo regale: sortearlo arruinaría la sorpresa.
    const candidates = (model?.wishes || []).flatMap((wish) =>
      wish.fulfilled || wish.reserved ? [] : wish.missing.map((entry) => ({ wishId: wish.id, wishTitle: wish.title, entry }))
    );
    if (!candidates.length) return null;
    return candidates[Math.min(candidates.length - 1, Math.floor(random() * candidates.length))];
  }

  // --- Radar: el deseo es lo que se busca -----------------------------------
  //
  // La búsqueda no se copia dentro del deseo ni el deseo dentro de la
  // búsqueda: el radar ya guarda a qué juego apunta cada búsqueda
  // (`entityType: "game"`, `entityId`, `entityConsoleId`), así que el vínculo
  // se lee de ahí. Borrar el deseo no toca la búsqueda, y viceversa.

  const RADAR_STATUS_RANK = { active: 0, paused: 1, draft: 2 };

  /** El nombre con el que «Buscar con Radar» creaba búsquedas antes de este vínculo. */
  function radarSearchName(entry) {
    return `${entry.title} (${entry.platform})`;
  }

  /**
   * La búsqueda del radar que persigue esta pieza, o null.
   *
   * Primero por entidad; si no hay, por el nombre que ponía el botón viejo,
   * para que una búsqueda creada antes siga apareciendo en su deseo en vez de
   * duplicarse. Las archivadas no cuentan: el dueño ya las retiró.
   */
  function findRadarSearch(entry, searches = []) {
    if (!entry?.gameId) return null;
    const live = (searches || []).filter((search) => search && search.status in RADAR_STATUS_RANK);
    const byEntity = live.filter(
      (search) =>
        search.entityType === "game" &&
        String(search.entityId) === String(entry.gameId) &&
        (!search.entityConsoleId || String(search.entityConsoleId) === String(entry.consoleId))
    );
    const name = radarSearchName(entry).toLowerCase();
    const candidates = byEntity.length
      ? byEntity
      : live.filter((search) => !search.entityId && String(search.name || "").trim().toLowerCase() === name);
    return candidates.sort((a, b) => RADAR_STATUS_RANK[a.status] - RADAR_STATUS_RANK[b.status])[0] || null;
  }

  /**
   * Si hay lugar para una búsqueda activa más. El techo lo guarda el radar
   * (`maxActiveSearches`); acá sólo se compara, para preguntar antes de que el
   * servidor rechace el alta.
   */
  function radarCapacity(searches = [], maxActive = Infinity) {
    const active = (searches || []).filter((search) => search?.status === "active").length;
    const cap = Number.isFinite(Number(maxActive)) ? Number(maxActive) : Infinity;
    return { active, cap, full: active >= cap };
  }

  /**
   * Las búsquedas activas que el dueño puede elegir borrar para hacer lugar,
   * la más vieja arriba. No se elige ninguna sola: decide él.
   */
  function radarRetirementCandidates(searches = []) {
    return (searches || [])
      .filter((search) => search?.status === "active")
      .slice()
      .sort(
        (a, b) =>
          String(a.createdAt || "").localeCompare(String(b.createdAt || "")) ||
          String(a.name || "").localeCompare(String(b.name || ""))
      );
  }

  // --- «Para mí» agrupado por deseo ------------------------------------------
  //
  // Cada match del feed ya dice qué juego encontró (`entityType: "game"`,
  // `entityId`, `entityConsoleId`), incluso en una búsqueda de varios títulos.
  // Con eso alcanza para saber a qué deseo pertenece, sin cargar el catálogo.

  const gameRefKey = (consoleId, gameId) => `${consoleId}/${gameId}`;

  /** `consola/juego` → los deseos que lo piden. Las colecciones usan su `catalogRef`. */
  function wishIndexByGame(wishesById = {}, franchises = {}) {
    const index = new Map();
    const add = (consoleId, gameId, wish) => {
      if (!consoleId || !gameId) return;
      const key = gameRefKey(consoleId, gameId);
      const list = index.get(key) || [];
      if (!list.some((item) => item.id === wish.id)) list.push(wish);
      index.set(key, list);
    };
    Object.values(wishesById || {}).forEach((raw) => {
      const wish = normalizeWish(raw);
      const ref = { id: wish.id, title: wish.title || franchises?.[wish.franchiseId]?.name || "Deseo" };
      if (wish.kind === "franchise") {
        (franchises?.[wish.franchiseId]?.releases || []).forEach((release) =>
          add(release.catalogRef?.consoleId || release.platformId, release.catalogRef?.gameId || release.id, ref)
        );
      } else {
        wish.items.forEach((item) => add(item.consoleId, item.gameId, ref));
      }
    });
    return index;
  }

  /**
   * Reparte el feed entre deseos, en el orden del feed. Una publicación va al
   * primer deseo que la pide; lo que no es de ningún deseo queda en `rest`.
   */
  function groupFeedByWish(items = [], index = new Map()) {
    const groups = new Map();
    const rest = [];
    (items || []).forEach((item) => {
      const wish = (item.matches || [])
        .filter((match) => match.entityType === "game")
        .map((match) => (index.get(gameRefKey(match.entityConsoleId, match.entityId)) || [])[0])
        .find(Boolean);
      if (!wish) {
        rest.push(item);
        return;
      }
      if (!groups.has(wish.id)) groups.set(wish.id, { wishId: wish.id, title: wish.title, items: [] });
      groups.get(wish.id).items.push(item);
    });
    return { groups: [...groups.values()], rest };
  }

  // Criterios seguros por tipo de plataforma. Antes una búsqueda creada desde
  // la wishlist nacía sin techo, sin originalidad, sin región y aceptando
  // cualquier completitud: todo lo que encontraba era «candidato».
  const RETRO_CARTRIDGE_CONSOLES = new Set(["snes", "n64", "genesis", "nes-clonica", "atari", "gb-original", "gb-color", "gba-sp"]);
  // Las de sobremesa con traba de región: un cartucho japonés o PAL no entra
  // (o no corre) en la consola del dueño. Las portátiles de Nintendo no tienen.
  const REGION_LOCKED_CARTRIDGE_CONSOLES = new Set(["snes", "n64", "genesis", "nes-clonica"]);
  const DISC_CONSOLES = new Set(["ps1", "ps2", "ps3", "ps4", "ps5", "psp", "gamecube", "wii", "dreamcast", "xbox-360-e"]);
  const ALWAYS_EXCLUDED = ["repro", "reproduction", "for parts", "broken", "empty case", "case only", "manual only", "art only"];

  function safeRadarCriteria(consoleId) {
    const criteria = { excludeTerms: [...ALWAYS_EXCLUDED] };
    if (RETRO_CARTRIDGE_CONSOLES.has(consoleId)) {
      // Cartucho retro: original obligatorio, loose aceptable.
      criteria.originalParts = "required";
      if (REGION_LOCKED_CARTRIDGE_CONSOLES.has(consoleId)) criteria.excludeRegions = ["ntsc-j", "pal"];
    } else if (DISC_CONSOLES.has(consoleId)) {
      // Disco o UMD: CIB preferido; un disco suelto se ve, pero no es la meta.
      criteria.preferTerms = ["cib", "complete in box", "complete", "with manual"];
      criteria.excludeTerms.push("disc only", "no case");
    }
    return criteria;
  }

  /** Techo de costo funcional a Miami: el precio alto del catálogo para ese título. */
  function radarCostCeiling(entry) {
    const high = Number(entry?.priceRange?.high);
    return Number.isFinite(high) && high > 0 ? Math.round(high) : null;
  }

  /**
   * Lo que se le pide al radar para que salga a buscar esta pieza.
   *
   * Nace con criterios seguros por plataforma y con el techo de costo del
   * catálogo. Sin un precio de catálogo defendible queda en borrador: buscar
   * sin techo es lo que llenaba la app de «candidatos» que nadie compraría.
   */
  function radarSearchDraft(entry) {
    const ceiling = radarCostCeiling(entry);
    const criteria = safeRadarCriteria(entry.consoleId);
    if (ceiling != null) criteria.maxTotalUsa = ceiling;
    return {
      name: radarSearchName(entry),
      platform: entry.platform,
      searchType: "chase",
      origin: "user",
      status: ceiling != null ? "active" : "draft",
      entityType: "game",
      entityId: entry.gameId,
      entityConsoleId: entry.consoleId,
      criteria,
      notes:
        ceiling != null
          ? `Creada desde Nacho's Wishlist. Techo de costo a Miami: USD ${ceiling} (precio alto del catálogo).`
          : "Creada desde Nacho's Wishlist. En borrador: falta el techo de costo; configuralo y activala."
    };
  }

  function createWishId(title, existingIds = [], now = Date.now()) {
    const slug = repo().normalizeSlug(title).replace(/\s+/g, "-").slice(0, 48) || "deseo";
    const taken = new Set(existingIds);
    let id = slug;
    if (taken.has(id)) id = `${slug}-${now.toString(36)}`;
    return id;
  }

  /**
   * Valida y arma el deseo a persistir. Un deseo sin juegos (o sin
   * colección) no se guarda: sería un texto suelto que nada puede cumplir.
   */
  function buildWish(input = {}, { existing = null, existingIds = [], now = new Date() } = {}) {
    // Editar no borra lo que el editor no muestra: la reserva y la fecha en
    // que se cumplió siguen siendo las que estaban.
    const draft = normalizeWish({
      ...input,
      createdAt: existing?.createdAt,
      reservation: input?.reservation !== undefined ? input.reservation : existing?.reservation,
      hardware:
        input?.kind === "hardware"
          ? { acquiredAt: existing?.hardware?.acquiredAt || "", ...(input?.hardware || {}) }
          : input?.hardware
    });
    if (draft.kind === "games" && !draft.items.length) throw new Error("Elegí al menos un juego para el deseo.");
    if (draft.kind === "franchise" && !draft.franchiseId) throw new Error("Elegí la colección temática.");
    if (draft.kind === "hardware") {
      const raw = input?.hardware || {};
      const badLinks = (Array.isArray(raw.links) ? raw.links : []).filter((link) => String(link?.url || "").trim() && !cleanUrl(link.url));
      if (badLinks.length) throw new Error("Los links tienen que empezar con http:// o https://.");
      if (String(raw.imageUrl || "").trim() && !draft.hardware.imageUrl) throw new Error("La imagen tiene que ser un link http(s).");
      ["priceLow", "priceHigh"].forEach((field) => {
        if (String(raw[field] ?? "").trim() !== "" && draft.hardware[field] == null) throw new Error("El precio tiene que ser un número en dólares.");
      });
    }
    if (!draft.title) throw new Error("Ponele un nombre al deseo.");
    const id = existing?.id || createWishId(draft.title, existingIds, now.getTime());
    const timestamp = now.toISOString();
    return { ...draft, id, createdAt: existing?.createdAt || timestamp, updatedAt: timestamp };
  }

  // --- Fetch + estado real del usuario ---------------------------------------

  async function fetchJson(url) {
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) throw new Error(`No se pudo cargar ${url}`);
    return response.json();
  }

  function composeFranchiseModels(franchises, gamesByConsole, consoles) {
    const franchiseRepo = window.FranchiseCollectionRepository;
    if (!franchiseRepo) return {};
    const overridden = repo().applyOverrides(consoles, { hideRemovedWishlistBase: false });
    const ownedPlatformIds = new Set(overridden.filter((item) => item.tengo === true).map((item) => item.id));
    return Object.fromEntries(
      Object.entries(franchises || {}).map(([franchiseId, franchise]) => [
        franchiseId,
        franchiseRepo.composeModel({
          franchise,
          gamesByConsole,
          ownedPlatformIds,
          trackedItems: repo().getFranchiseTrackedItems(franchiseId)
        })
      ])
    );
  }

  /**
   * Arma el modelo completo a partir de los tres catálogos ya leídos y del
   * estado del usuario que tiene la capa central. Es lo mismo que ve la
   * página; `scripts/wishlist-gifts.mjs` lo llama con los archivos del repo
   * para que un agente lea exactamente esta wishlist, no una copia.
   */
  function composeFromPayloads({ consolesPayload = {}, gamesPayload = {}, franchisesPayload = {} } = {}) {
    const consoles = repo().mergeWithAdditions(consolesPayload.consolas || []);
    const consolesById = Object.fromEntries(consoles.map((item) => [item.id, item]));
    const consoleIds = new Set([
      ...Object.keys(gamesPayload.byConsole || {}),
      ...Object.keys(repo().readDetailEdits()).filter((key) => !repo().isAuxiliaryBucketKey(key))
    ]);

    const baseGamesByConsole = {};
    const gamesByConsole = {};
    consoleIds.forEach((consoleId) => {
      const base = gamesPayload.byConsole?.[consoleId]?.juegosCatalogo || [];
      baseGamesByConsole[consoleId] = base;
      gamesByConsole[consoleId] = repo().getGamesForConsole({ [consoleId]: base }, consoleId);
    });

    const franchises = franchisesPayload.franchises || {};
    const franchiseModels = composeFranchiseModels(franchises, gamesByConsole, consoles);
    const wishesById = repo().getPersonalWishes();

    return {
      ...composeModel({ wishesById, gamesByConsole, consolesById, franchiseModels }),
      wishesById,
      gamesByConsole,
      baseGamesByConsole,
      consolesById,
      franchiseOptions: Object.values(franchises).map((franchise) => ({ id: franchise.id, name: franchise.name }))
    };
  }

  async function load() {
    // Igual que el tracker: sin esperar el estado del servidor, la página
    // diría que no tenés nada, y eso parece un dato.
    await Promise.resolve(window.DataStore?.ready);

    const [consolesPayload, gamesPayload, franchisesPayload] = await Promise.all([
      fetchJson(CONSOLES_URL),
      fetchJson(GAMES_URL),
      fetchJson(FRANCHISES_URL).catch(() => ({ franchises: {} }))
    ]);
    return composeFromPayloads({ consolesPayload, gamesPayload, franchisesPayload });
  }

  // --- Escritura: siempre por la capa central --------------------------------

  function saveWish(input, { wishesById = {} } = {}) {
    const existing = input?.id ? wishesById[input.id] || null : null;
    const wish = buildWish(input, { existing, existingIds: Object.keys(wishesById) });
    repo().persistPersonalWish(wish.id, wish);
    return wish;
  }

  function deleteWish(wishId) {
    return repo().removePersonalWish(wishId);
  }

  /**
   * Reserva (o libera, con `reservation` null) un deseo: alguien avisó que lo
   * regala. Toca sólo el deseo; nada de la colección cambia.
   */
  function setReservation(wishId, reservation, { wishesById = {}, now = new Date() } = {}) {
    const existing = wishesById?.[wishId];
    if (!existing) throw new Error(`No hay un deseo «${wishId}».`);
    const next = reservation ? normalizeReservation({ at: now.toISOString(), ...reservation }) : null;
    if (reservation && !next) throw new Error("La reserva necesita el nombre de quién lo regala.");
    const wish = { ...existing, id: wishId, reservation: next, updatedAt: now.toISOString() };
    repo().persistPersonalWish(wishId, wish);
    return wish;
  }

  /** «Ya lo tengo» de una consola o control deseado: guarda la fecha y lo da por cumplido. */
  function markHardwareAcquired(wishId, { wishesById = {}, now = new Date() } = {}) {
    const existing = wishesById?.[wishId];
    if (!existing || existing.kind !== "hardware") throw new Error("Ese deseo no es una consola ni un control.");
    const timestamp = now.toISOString();
    const wish = {
      ...existing,
      id: wishId,
      hardware: { ...normalizeHardware(existing.hardware), acquiredAt: timestamp },
      reservation: null,
      updatedAt: timestamp
    };
    repo().persistPersonalWish(wishId, wish);
    return wish;
  }

  /** «Ya lo tengo» marca el juego real, el mismo que ves en la consola. */
  function markGameOwned(entry, baseGamesByConsole) {
    if (entry?.source !== "game") throw new Error("Esta pieza se marca desde su colección temática.");
    const baseGames = baseGamesByConsole?.[entry.consoleId] || [];
    return repo().persistGamePatch(entry.consoleId, entry.gameId, { ownershipType: "physical" }, baseGames);
  }

  window.PersonalWishlistRepository = {
    // puras
    itemKey,
    normalizeWish,
    annotateWish,
    composeModel,
    budgetTier,
    typicalPrice,
    groupHardwareByTier,
    wishSectionId,
    groupWishesBySection,
    missingCost,
    composeFromPayloads,
    hardwareTypeOptions: () => HARDWARE_TYPES.map((id) => ({ id, label: HARDWARE_TYPE_LABELS[id] })),
    hardwareConditionOptions: () => HARDWARE_CONDITIONS.map((id) => ({ id, label: HARDWARE_CONDITION_LABELS[id] })),
    searchGames,
    pickSurprise,
    radarSearchName,
    findRadarSearch,
    radarSearchDraft,
    radarCapacity,
    radarRetirementCandidates,
    wishIndexByGame,
    groupFeedByWish,
    createWishId,
    buildWish,
    // con efectos
    load,
    saveWish,
    deleteWish,
    markGameOwned,
    setReservation,
    markHardwareAcquired
  };
})();
