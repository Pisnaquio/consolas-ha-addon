(() => {
  /**
   * Nacho's Wishlist — los deseos reales del dueño.
   *
   * No es Oportunidades (los remates) ni las recomendaciones del radar. Es la
   * lista que el dueño arma a mano para el día que quiera darse un gusto:
   * cualquier pieza que figure acá es, por definición, un regalo que vale.
   *
   * Cada pieza que falta puede quedar a cargo del Radar sin salir de acá: el
   * interruptor crea la búsqueda apuntando al juego y lo que encuentra se ve
   * debajo de la pieza. Antes había que saltar a Búsquedas con un formulario
   * medio lleno, y el deseo y la búsqueda quedaban sin relación.
   *
   * Por eso la página muestra lo que falta antes que lo que ya está, y no
   * opina de precios: el precio de referencia es una ayuda para saber de qué
   * orden es el gasto, no un veredicto. Todo el estado sale de
   * `PersonalWishlistRepository`; esta página sólo decide cómo mostrarlo.
   */
  const wishlist = window.PersonalWishlistRepository;
  const radar = window.RadarRepository;
  const root = document.getElementById("nachosWishlistRoot");

  const FILTERS = [
    { id: "pending", label: "Me faltan" },
    { id: "fulfilled", label: "Cumplidos" },
    { id: "all", label: "Todos" }
  ];

  let model = null;
  let error = "";
  let feedback = "";
  let feedbackTone = "info";
  let busy = false;
  let filter = "pending";
  let editor = null;
  let surprise = null;
  // Sin backend (modo local) no hay radar: la página sigue andando sin él.
  let radarSearches = null;
  let radarMaxActive = Infinity;
  // Al llegar al techo de búsquedas activas, el dueño elige cuáles borrar.
  // `target` es lo que se quería hacer: crear la de una pieza o reanudar una.
  let capPicker = null;
  // Lo reservado como regalo no se muestra hasta que el dueño lo pida.
  let showReserved = false;
  // Qué está desplegado: secciones, deseos, lo que ya tenés y lo que encontró
  // el Radar. Todo arranca plegado para que la página entre en una pantalla;
  // el conjunto sobrevive a cada repintado (la página se rearma entera
  // después de cada acción).
  const openKeys = new Set();

  const escapeHtml = (value = "") =>
    String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");

  function setFeedback(message, tone = "info") {
    feedback = message || "";
    feedbackTone = tone;
  }

  async function loadRadar() {
    if (!radar) return null;
    try {
      const [, preferences] = await Promise.all([radar.load(), radar.getPreferences().catch(() => null)]);
      radarMaxActive = preferences?.maxActiveSearches ?? Infinity;
      return radar.getSearches();
    } catch {
      return null;
    }
  }

  async function reload() {
    const [nextModel, searches] = await Promise.all([wishlist.load(), loadRadar()]);
    model = nextModel;
    radarSearches = searches;
  }

  async function perform(pending, action, success) {
    if (busy) return;
    busy = true;
    setFeedback(pending);
    render();
    try {
      await action();
      await reload();
      setFeedback(success, "success");
    } catch (err) {
      setFeedback(err.message, "error");
    }
    busy = false;
    render();
  }

  const usd = (value) => `USD ${Number(value).toLocaleString("es-AR")}`;
  const plural = (count, [one, many]) => `${count} ${count === 1 ? one : many}`;

  /** Atributos de un <details> cuyo estado abierto se recuerda entre repintados. */
  function disclosure(key) {
    return `data-open-key="${escapeHtml(key)}"${openKeys.has(key) ? " open" : ""}`;
  }

  /** Tira de tapas para el resumen plegado: se ve de un vistazo qué hay adentro. */
  function coverStrip(entries, max = 5) {
    const shown = entries.slice(0, max);
    const rest = entries.length - shown.length;
    if (!shown.length) return "";
    return `<span class="nw-strip" aria-hidden="true">${shown
      .map((entry) => `<img class="nw-strip-img" src="${escapeHtml(entry.coverUrl)}" alt="" loading="lazy" />`)
      .join("")}${rest > 0 ? `<span class="nw-strip-more">+${rest}</span>` : ""}</span>`;
  }

  function priceLine(range) {
    if (!range || (range.low == null && range.mid == null && range.high == null)) return "";
    if (range.mid != null) return `típico USD ${range.mid}`;
    return [range.low != null ? `desde USD ${range.low}` : "", range.high != null ? `hasta USD ${range.high}` : ""]
      .filter(Boolean)
      .join(" · ");
  }

  // --- Radar por pieza ----------------------------------------------------------

  const RADAR_STATE = {
    active: "El Radar lo está buscando",
    paused: "Búsqueda en pausa",
    draft: "Búsqueda en borrador"
  };

  function radarSearchFor(entry) {
    return radarSearches ? wishlist.findRadarSearch(entry, radarSearches) : null;
  }

  /** El botón que prende o apaga el radar para una pieza. */
  function radarToggle(wishId, entry) {
    if (!radarSearches || !entry.gameId) return "";
    const ref = `${escapeHtml(wishId)}|${escapeHtml(entry.key)}`;
    const disabled = busy ? " disabled" : "";
    const search = radarSearchFor(entry);
    if (!search) {
      return `<button class="btn-link btn-primary" type="button" data-radar-start="${ref}"${disabled}>Que el Radar lo busque</button>`;
    }
    const next = search.status === "active" ? "paused" : "active";
    return `<button class="btn-link" type="button" data-radar-status="${escapeHtml(search.id)}" data-radar-next="${next}"${disabled}>${
      search.status === "active" ? "Pausar Radar" : "Reanudar Radar"
    }</button>`;
  }

  function radarResult(result) {
    const band = result.band ? radar.getBandLabel(result.band) : "";
    return `<li>
      <a href="${escapeHtml(result.listingUrl)}" target="_blank" rel="noreferrer noopener">${escapeHtml(result.title)}</a>
      <span class="muted">${escapeHtml([result.priceLabel, band].filter(Boolean).join(" · "))}</span>
    </li>`;
  }

  // --- Techo de búsquedas activas -------------------------------------------------

  function openCapPicker(target) {
    capPicker = { target, selected: new Set() };
    setFeedback("");
    render();
    root.querySelector(".nw-cap")?.scrollIntoView({ block: "nearest" });
  }

  /** Si no hay lugar, abre la lista para elegir qué borrar y devuelve true. */
  function blockedByCap(target) {
    if (!wishlist.radarCapacity(radarSearches, radarMaxActive).full) return false;
    openCapPicker(target);
    return true;
  }

  function capPickerPanel() {
    if (!capPicker || !radarSearches) return "";
    const { active, cap } = wishlist.radarCapacity(radarSearches, radarMaxActive);
    const needed = Math.max(1, active - cap + 1);
    const chosen = capPicker.selected.size;
    const candidates = wishlist.radarRetirementCandidates(radarSearches);
    const day = (value) => String(value || "").slice(0, 10);
    return `<section class="detail-block nw-cap" aria-label="Llegaste al límite de búsquedas">
      <h2>Llegaste al límite de búsquedas</h2>
      <p>El Radar tiene ${active} búsquedas activas y el límite es ${cap}. Para que busque
        <strong>${escapeHtml(capPicker.target.label)}</strong>, elegí ${needed === 1 ? "cuál borrar" : `al menos ${needed} para borrar`}.
        Las de más arriba son las más viejas.</p>
      <ul class="nw-cap-list">${candidates
        .map(
          (search) => `<li><label class="nw-result${capPicker.selected.has(search.id) ? " is-chosen" : ""}">
            <input type="checkbox" data-cap-pick="${escapeHtml(search.id)}"${capPicker.selected.has(search.id) ? " checked" : ""} />
            <span><strong>${escapeHtml(search.name)}</strong><span class="muted"> · ${escapeHtml(
              [search.platformLabel || search.platform, `${search.activeMatches || 0} publicaciones`, day(search.createdAt) && `creada ${day(search.createdAt)}`]
                .filter(Boolean)
                .join(" · ")
            )}</span></span>
          </label></li>`
        )
        .join("")}</ul>
      <div class="card-actions">
        <button class="btn-link btn-primary" type="button" data-action="cap-confirm"${chosen < needed || busy ? " disabled" : ""}>${
          chosen ? `Borrar ${chosen} y buscar` : "Elegí qué borrar"
        }</button>
        <button class="btn-link" type="button" data-action="cap-cancel">Cancelar</button>
      </div>
    </section>`;
  }

  function confirmCapPicker() {
    const ids = [...capPicker.selected];
    const names = radarSearches.filter((search) => ids.includes(search.id)).map((search) => `• ${search.name}`);
    if (!window.confirm(`¿Borrar ${ids.length === 1 ? "esta búsqueda" : `estas ${ids.length} búsquedas`}?\n\n${names.join("\n")}`)) return;
    const { target } = capPicker;
    perform(
      `Borrando ${ids.length === 1 ? "1 búsqueda" : `${ids.length} búsquedas`}…`,
      async () => {
        for (const id of ids) await radar.deleteSearch(id);
        capPicker = null;
        if (target.entry) await startRadar(target.entry);
        else await radar.setStatus(target.searchId, "active");
      },
      `Listo: ${ids.length === 1 ? "borré 1 búsqueda" : `borré ${ids.length} búsquedas`} y el Radar ya busca ${target.label}.`
    );
  }

  /** Lo que encontró el Radar para esta pieza, debajo de ella. */
  function radarFindings(entry) {
    const search = radarSearchFor(entry);
    if (!search) return "";
    const top = radar.pickTopResults(search.results || [], 3);
    const checked = radar.formatAgo(search.lastCheckedAt);
    const found = search.activeMatches || 0;
    const summary = [
      RADAR_STATE[search.status] || search.status,
      found ? `${found} ${found === 1 ? "publicación" : "publicaciones"}` : checked ? "todavía nada" : "primera vuelta pendiente",
      checked ? `revisó ${checked}` : ""
    ]
      .filter(Boolean)
      .join(" · ");
    return `<div class="nw-radar">
      <p class="nw-radar-state is-${escapeHtml(search.status)}">${escapeHtml(summary)}
        <a href="./chasing-games.html">Ajustar búsqueda</a></p>
      ${search.lastError ? `<p class="nw-warning">La última vuelta falló: ${escapeHtml(search.lastError)}</p>` : ""}
      ${
        top.length
          ? `<details class="nw-radar-more" ${disclosure(`radar:${search.id}`)}>
              <summary>Ver ${top.length === 1 ? "la mejor publicación" : `las ${top.length} mejores publicaciones`}</summary>
              <ul class="nw-radar-results">${top.map(radarResult).join("")}</ul>
            </details>`
          : ""
      }
    </div>`;
  }

  // --- Hero ------------------------------------------------------------------

  function heroSection() {
    const totals = model.totals;
    const summary = totals.wishes
      ? `${totals.pending} ${totals.pending === 1 ? "deseo pendiente" : "deseos pendientes"} · ${totals.missingPieces} ${
          totals.missingPieces === 1 ? "pieza que te falta" : "piezas que te faltan"
        }${totals.fulfilled ? ` · ${totals.fulfilled} ${totals.fulfilled === 1 ? "cumplido" : "cumplidos"}` : ""}${
          totals.reserved ? ` · ${totals.reserved} ${totals.reserved === 1 ? "reservado" : "reservados"} como regalo` : ""
        }`
      : "Todavía no agregaste ningún deseo.";
    return `<header class="detail-hero nw-hero">
      <p class="eyebrow">Deseos de verdad</p>
      <h1>Nacho's Wishlist</h1>
      <p class="nw-summary">Lo que de verdad querés. No son recomendaciones ni oportunidades de mercado: cualquier cosa de acá que aparezca es un regalo que vale.</p>
      <p class="nw-count">${escapeHtml(summary)}</p>
      <div class="card-actions">
        <button class="btn-link btn-primary" type="button" data-action="new-wish"${editor ? " disabled" : ""}>Agregar deseo</button>
        ${totals.missingPieces ? `<button class="btn-link" type="button" data-action="surprise">Elegime un regalo</button>` : ""}
      </div>
    </header>`;
  }

  /**
   * Las colecciones temáticas (God of War) siempre a mano, haya o no un deseo
   * para ellas: antes el único camino era un link chico dentro de su deseo, el
   * último de la lista, y el dueño no lo encontraba.
   */
  function collectionsLinks() {
    const options = model.franchiseOptions || [];
    if (!options.length) return "";
    return `<nav class="nw-collections" aria-label="Colecciones temáticas">
      <span class="muted">Abrir el tracker:</span>
      ${options
        .map(
          (option) =>
            `<a class="btn-link" href="./franchise-collection.html?id=${encodeURIComponent(option.id)}">${escapeHtml(option.name)} →</a>`
        )
        .join("")}
    </nav>`;
  }

  function surpriseBlock() {
    if (!surprise) return "";
    const { entry, wishTitle } = surprise;
    return `<section class="nw-surprise" aria-live="polite">
      <img class="nw-cover" src="${escapeHtml(entry.coverUrl)}" alt="" loading="lazy" />
      <div>
        <p class="eyebrow">Hoy te regalás</p>
        <p class="nw-surprise-title">${escapeHtml(entry.title)}</p>
        <p class="muted">${escapeHtml([entry.platform, wishTitle, priceLine(entry.priceRange)].filter(Boolean).join(" · "))}</p>
      </div>
      <div class="nw-surprise-actions">
        ${radarToggle(surprise.wishId, entry)}
        <button class="btn-link" type="button" data-action="surprise">Otro</button>
        <button class="btn-link" type="button" data-action="close-surprise">Cerrar</button>
      </div>
    </section>`;
  }

  // --- Editor (alta y edición) -----------------------------------------------

  function emptyHardwareDraft() {
    return { type: "console", consoleId: "", platform: "", edition: "", condition: "cib-preferred", priceLow: "", priceHigh: "", priceNote: "", imageUrl: "", link1: "", link2: "" };
  }

  function hardwareDraft(hardware) {
    if (!hardware) return emptyHardwareDraft();
    const [link1, link2] = hardware.links || [];
    const price = (value) => (value == null ? "" : String(value));
    return {
      type: hardware.type,
      consoleId: hardware.consoleId,
      platform: hardware.platform,
      edition: hardware.edition,
      condition: hardware.condition,
      priceLow: price(hardware.priceLow),
      priceHigh: price(hardware.priceHigh),
      priceNote: hardware.priceNote,
      imageUrl: hardware.imageUrl,
      link1: link1?.url || "",
      link2: link2?.url || ""
    };
  }

  function openEditor(wish = null) {
    editor = wish
      ? {
          id: wish.id,
          kind: wish.kind,
          title: wish.title,
          note: wish.note,
          franchiseId: wish.franchiseId,
          items: wish.kind === "games" ? wish.entries.map((entry) => ({ ...entry })) : [],
          hardware: hardwareDraft(wish.hardware),
          query: ""
        }
      : { id: "", kind: "games", title: "", note: "", franchiseId: "", items: [], hardware: emptyHardwareDraft(), query: "" };
    surprise = null;
    render();
    root.querySelector(editor.kind === "games" ? "[data-editor-query]" : "[data-editor-title]")?.focus();
  }

  /** El texto del botón sale del sitio: «Ver en eBay», «Ver en PlayStation». */
  function linkLabel(url) {
    const host = String(url || "").replace(/^https?:\/\//i, "").split(/[/?#]/)[0].replace(/^www\./, "").toLowerCase();
    const known = { "ebay.com": "eBay", "playstation.com": "PlayStation", "direct.playstation.com": "PlayStation Direct", "nintendo.com": "Nintendo", "amazon.com": "Amazon" };
    const name = known[host] || Object.entries(known).find(([domain]) => host.endsWith(`.${domain}`))?.[1] || host;
    return name ? `Ver en ${name}` : "Ver link";
  }

  function hardwareFields() {
    const hw = editor.hardware;
    const option = (value, label, current) =>
      `<option value="${escapeHtml(value)}"${value === current ? " selected" : ""}>${escapeHtml(label)}</option>`;
    const consoles = Object.values(model.consolesById || {}).sort((a, b) => String(a.nombre).localeCompare(String(b.nombre)));
    return `<div class="nw-hw-grid">
      <label class="nw-field">Qué es
        <select data-hw-field="type">${wishlist.hardwareTypeOptions().map((item) => option(item.id, item.label, hw.type)).join("")}</select>
      </label>
      <label class="nw-field">Consola de la colección (opcional)
        <select data-hw-field="consoleId">
          ${option("", "Ninguna o no está", hw.consoleId)}
          ${consoles.map((item) => option(item.id, item.nombre, hw.consoleId)).join("")}
        </select>
      </label>
      <label class="nw-field">Plataforma, si no está en la lista
        <input type="text" data-hw-field="platform" value="${escapeHtml(hw.platform)}" placeholder="Xbox original" maxlength="80" />
      </label>
      <label class="nw-field">Edición o color
        <input type="text" data-hw-field="edition" value="${escapeHtml(hw.edition)}" placeholder="Jungle Green" maxlength="120" />
      </label>
      <label class="nw-field">Precio desde (USD, sin envío)
        <input type="number" min="0" step="1" inputmode="decimal" data-hw-field="priceLow" value="${escapeHtml(hw.priceLow)}" />
      </label>
      <label class="nw-field">Precio hasta (USD, sin envío)
        <input type="number" min="0" step="1" inputmode="decimal" data-hw-field="priceHigh" value="${escapeHtml(hw.priceHigh)}" />
      </label>
      <label class="nw-field nw-field-wide">Estado
        <select data-hw-field="condition">${wishlist.hardwareConditionOptions().map((item) => option(item.id, item.label, hw.condition)).join("")}</select>
      </label>
      <label class="nw-field nw-field-wide">Link principal
        <input type="url" data-hw-field="link1" value="${escapeHtml(hw.link1)}" placeholder="https://www.ebay.com/sch/…" />
      </label>
      <label class="nw-field nw-field-wide">Otro link (opcional)
        <input type="url" data-hw-field="link2" value="${escapeHtml(hw.link2)}" />
      </label>
      <label class="nw-field nw-field-wide">Foto (link, opcional)
        <input type="url" data-hw-field="imageUrl" value="${escapeHtml(hw.imageUrl)}" placeholder="Si queda vacío, usa la foto de la consola" />
      </label>
      <label class="nw-field nw-field-wide">Sobre el precio (opcional)
        <input type="text" data-hw-field="priceNote" value="${escapeHtml(hw.priceNote)}" placeholder="Ventas en eBay EE.UU., diciembre 2026" maxlength="240" />
      </label>
    </div>`;
  }

  function selectedChips() {
    if (!editor.items.length) return `<p class="muted nw-hint">Todavía no elegiste juegos.</p>`;
    return `<ul class="nw-chips">${editor.items
      .map(
        (item) => `<li class="chip">${escapeHtml(item.title)} <span class="muted">· ${escapeHtml(item.platform)}</span>
          <button type="button" class="nw-chip-remove" data-remove-item="${escapeHtml(item.key)}" aria-label="Sacar ${escapeHtml(item.title)}">×</button></li>`
      )
      .join("")}</ul>`;
  }

  function searchResults() {
    if (!editor.query.trim()) return `<p class="muted nw-hint">Buscá por juego y consola: «donkey snes», «pokemon game boy color».</p>`;
    const results = wishlist.searchGames(editor.query, model);
    if (!results.length) return `<p class="muted nw-hint">No hay juegos con ese nombre en la biblioteca.</p>`;
    const chosen = new Set(editor.items.map((item) => item.key));
    return `<ul class="nw-results">${results
      .map(
        (result) => `<li>
          <label class="nw-result${chosen.has(result.key) ? " is-chosen" : ""}">
            <input type="checkbox" data-pick-item="${escapeHtml(result.key)}"${chosen.has(result.key) ? " checked" : ""} />
            <img class="nw-thumb" src="${escapeHtml(result.coverUrl)}" alt="" loading="lazy" />
            <span><strong>${escapeHtml(result.title)}</strong><span class="muted"> · ${escapeHtml(result.platform)}${
              result.hasReproduction ? " · tenés una reproducción" : result.owned ? " · ya lo tenés" : ""
            }</span></span>
          </label>
        </li>`
      )
      .join("")}</ul>`;
  }

  function editorPanel() {
    if (!editor) return "";
    const franchiseOptions = model.franchiseOptions || [];
    return `<section class="detail-block nw-editor" aria-label="${editor.id ? "Editar deseo" : "Nuevo deseo"}">
      <div class="nw-editor-head">
        <h2>${editor.id ? "Editar deseo" : "Nuevo deseo"}</h2>
        <div class="pill-group" role="group" aria-label="Qué tipo de deseo">
          <button class="pill${editor.kind === "games" ? " is-active" : ""}" type="button" data-editor-kind="games">Juegos</button>
          ${
            franchiseOptions.length
              ? `<button class="pill${editor.kind === "franchise" ? " is-active" : ""}" type="button" data-editor-kind="franchise">Colección temática</button>`
              : ""
          }
          <button class="pill${editor.kind === "hardware" ? " is-active" : ""}" type="button" data-editor-kind="hardware">Consola o control</button>
        </div>
      </div>
      ${
        editor.kind === "hardware"
          ? hardwareFields()
          : editor.kind === "games"
          ? `<label class="nw-field">Buscar juegos
              <input type="search" data-editor-query value="${escapeHtml(editor.query)}" placeholder="donkey snes" autocomplete="off" />
            </label>
            <div data-editor-results>${searchResults()}</div>
            <div data-editor-chips>${selectedChips()}</div>`
          : `<label class="nw-field">Colección
              <select data-editor-franchise>
                <option value="">Elegí una colección</option>
                ${franchiseOptions
                  .map(
                    (option) =>
                      `<option value="${escapeHtml(option.id)}"${option.id === editor.franchiseId ? " selected" : ""}>${escapeHtml(option.name)}</option>`
                  )
                  .join("")}
              </select>
            </label>
            <p class="muted nw-hint">Cuenta como cumplido cuando tengas en físico todos los lanzamientos principales de la estantería.</p>`
      }
      <label class="nw-field">Nombre del deseo
        <input type="text" data-editor-title value="${escapeHtml(editor.title)}" placeholder="${
          editor.kind === "games" ? "Todos los Donkey Kong de Super Nintendo" : editor.kind === "hardware" ? "Nintendo 64 Jungle Green" : "Colección God of War"
        }" maxlength="120" />
      </label>
      <label class="nw-field">Nota (opcional)
        <input type="text" data-editor-note value="${escapeHtml(editor.note)}" placeholder="CIB si aparece a buen precio" maxlength="240" />
      </label>
      <div class="card-actions">
        <button class="btn-link btn-primary" type="button" data-action="save-wish"${busy ? " disabled" : ""}>Guardar deseo</button>
        <button class="btn-link" type="button" data-action="cancel-editor">Cancelar</button>
      </div>
    </section>`;
  }

  /** Repinta sólo resultados y elegidos, para no robarle el foco al buscador. */
  function refreshEditorLists() {
    const results = root.querySelector("[data-editor-results]");
    const chips = root.querySelector("[data-editor-chips]");
    if (results) results.innerHTML = searchResults();
    if (chips) chips.innerHTML = selectedChips();
    bindEditorLists();
  }

  function editorTitleDefault() {
    if (editor.title.trim()) return editor.title.trim();
    if (editor.kind === "franchise") {
      const option = (model.franchiseOptions || []).find((item) => item.id === editor.franchiseId);
      return option ? `Colección ${option.name}` : "";
    }
    return editor.items.length === 1 ? editor.items[0].title : "";
  }

  function hardwareInput(hw) {
    return {
      type: hw.type,
      consoleId: hw.consoleId,
      platform: hw.platform,
      edition: hw.edition,
      condition: hw.condition,
      priceLow: hw.priceLow,
      priceHigh: hw.priceHigh,
      priceNote: hw.priceNote,
      imageUrl: hw.imageUrl,
      links: [hw.link1, hw.link2].filter((url) => String(url || "").trim()).map((url) => ({ label: linkLabel(url), url: url.trim() }))
    };
  }

  function saveEditor() {
    const input = {
      id: editor.id || undefined,
      kind: editor.kind,
      title: editorTitleDefault(),
      note: editor.note,
      franchiseId: editor.franchiseId,
      items: editor.items.map((item) => ({ consoleId: item.consoleId, gameId: item.gameId })),
      hardware: editor.kind === "hardware" ? hardwareInput(editor.hardware) : undefined
    };
    const editing = Boolean(editor.id);
    perform(
      "Guardando deseo…",
      async () => {
        const saved = wishlist.saveWish(input, { wishesById: model.wishesById });
        // Que el deseo recién guardado quede a la vista, no plegado al fondo.
        openKeys.add(`section:${wishlist.wishSectionId(saved)}`);
        openKeys.add(`wish:${saved.id}`);
        editor = null;
      },
      editing ? "Deseo actualizado." : "Deseo agregado."
    );
  }

  // --- Lista de deseos ---------------------------------------------------------

  function pieceRow(wish, entry) {
    const price = priceLine(entry.priceRange);
    const action = entry.hasReproduction
      ? `<a class="btn-link" href="${escapeHtml(window.CollectionRepository.getConsoleGamesHref(entry.consoleId))}">Ver biblioteca</a>`
      : entry.source === "game"
        ? `<button class="btn-link" type="button" data-mark-owned="${escapeHtml(wish.id)}|${escapeHtml(entry.key)}"${
            busy ? " disabled" : ""
          }>Ya lo tengo</button>`
        : `<a class="btn-link" href="./franchise-collection.html?id=${encodeURIComponent(wish.franchiseId)}">Marcar en la colección</a>`;
    return `<li class="nw-piece">
      <img class="nw-cover" src="${escapeHtml(entry.coverUrl)}" alt="" loading="lazy" />
      <div class="nw-piece-id">
        <p class="nw-piece-title">${escapeHtml(entry.title)}</p>
        <p class="muted">${escapeHtml([entry.platform, price].filter(Boolean).join(" · "))}${
          entry.hasReproduction ? ` · <span class="nw-tag">Tenés una reproducción</span>` :
            entry.ownershipType === "digital" ? ` · <span class="nw-tag">la tenés en digital</span>` : ""
        }</p>
        ${entry.exists ? "" : `<p class="nw-warning">Este juego ya no está en la biblioteca de la consola.</p>`}
      </div>
      <div class="nw-piece-actions">
        ${radarToggle(wish.id, entry)}
        ${action}
      </div>
      ${radarFindings(entry)}
    </li>`;
  }

  function hardwarePrice(range) {
    if (!range) return "";
    const { low, high } = range;
    if (low != null && high != null) return low === high ? `USD ${low}` : `USD ${low}–${high}`;
    return `USD ${low ?? high}`;
  }

  /**
   * Una consola o un control: plegado muestra foto, nombre, edición y precio,
   * que es lo que hace falta para elegir. Estado, notas, links y acciones
   * quedan al desplegar.
   */
  function hardwareCard(wish) {
    const entry = wish.entries[0];
    const day = (value) => String(value || "").slice(0, 10);
    const meta = [entry.edition || entry.hardwareTypeLabel, entry.platform].filter(Boolean).join(" · ");
    const price = hardwarePrice(entry.priceRange);
    return `<details class="nw-wish nw-hw${wish.fulfilled ? " is-fulfilled" : ""}${wish.reserved ? " is-reserved" : ""}" ${disclosure(`wish:${wish.id}`)}>
      <summary class="nw-hw-summary">
        <img class="nw-hw-photo" src="${escapeHtml(entry.coverUrl)}" alt="" loading="lazy" />
        <span class="nw-wish-main">
          <span class="nw-wish-title">${escapeHtml(wish.title)}</span>
          ${meta ? `<span class="nw-wish-meta">${escapeHtml(meta)}</span>` : ""}
          ${price ? `<span class="nw-hw-price">${escapeHtml(price)} <span class="muted">sin envío</span></span>` : ""}
          ${wish.reserved ? `<span class="nw-tag">🎁 Reservado</span>` : ""}
          ${wish.fulfilled ? `<span class="nw-tag">Ya lo tenés</span>` : ""}
        </span>
      </summary>
      <div class="nw-wish-body">
        <p class="muted nw-hw-condition">${escapeHtml(entry.conditionLabel)}</p>
        ${entry.priceNote ? `<p class="muted nw-hint">${escapeHtml(entry.priceNote)}</p>` : ""}
        ${wish.note ? `<p class="nw-wish-note">${escapeHtml(wish.note)}</p>` : ""}
        ${
          wish.reserved
            ? `<p class="nw-tag">Reservado por ${escapeHtml(wish.reservation.by)}${
                wish.reservation.note ? ` · ${escapeHtml(wish.reservation.note)}` : ""
              }</p>`
            : ""
        }
        ${wish.fulfilled && entry.acquiredAt ? `<p class="nw-tag">Lo tenés desde ${escapeHtml(day(entry.acquiredAt))}</p>` : ""}
        ${
          entry.links.length
            ? `<p class="nw-hw-links">${entry.links
                .map(
                  (link) =>
                    `<a class="btn-link" href="${escapeHtml(link.url)}" target="_blank" rel="noreferrer noopener">${escapeHtml(link.label || "Ver link")}</a>`
                )
                .join("")}</p>`
            : ""
        }
        <footer class="nw-wish-actions">
          ${
            wish.fulfilled
              ? ""
              : `<button class="btn-link" type="button" data-hw-acquired="${escapeHtml(wish.id)}"${busy ? " disabled" : ""}>Ya lo tengo</button>`
          }
          ${wish.reserved ? `<button class="btn-link" type="button" data-unreserve="${escapeHtml(wish.id)}"${busy ? " disabled" : ""}>Quitar reserva</button>` : ""}
          <button class="btn-link" type="button" data-edit-wish="${escapeHtml(wish.id)}">Editar</button>
          <button class="btn-link" type="button" data-delete-wish="${escapeHtml(wish.id)}">Borrar deseo</button>
        </footer>
      </div>
    </details>`;
  }

  /** La línea de contexto del resumen plegado: cuánto sale lo que falta y qué busca el Radar. */
  function wishMeta(wish) {
    if (wish.fulfilled) return wish.kind === "franchise" ? `Colección ${wish.franchiseName || ""} completa` : "Cumplido";
    const cost = wishlist.missingCost(wish);
    const hunting = wish.missing.filter((entry) => radarSearchFor(entry)?.status === "active").length;
    return [
      wish.kind === "franchise" ? `Estantería física de ${wish.franchiseName || wish.franchiseId}` : "",
      cost.priced
        ? `≈ ${usd(cost.total)} lo que falta${cost.priced < cost.missing ? ` (${cost.priced} de ${cost.missing} con precio)` : ""}`
        : "",
      hunting ? `${hunting} en el Radar` : ""
    ]
      .filter(Boolean)
      .join(" · ");
  }

  function wishCard(wish) {
    if (wish.kind === "hardware") return hardwareCard(wish);
    const percent = wish.total ? Math.round((wish.owned / wish.total) * 100) : 0;
    const owned = wish.entries.filter((entry) => entry.owned);
    const progress =
      wish.total === 1 ? (wish.fulfilled ? "Ya lo tenés" : "Te falta") : `${wish.owned} de ${wish.total}`;
    const meta = wishMeta(wish);
    return `<details class="nw-wish${wish.fulfilled ? " is-fulfilled" : ""}" ${disclosure(`wish:${wish.id}`)}>
      <summary class="nw-wish-summary">
        <span class="nw-wish-main">
          <span class="nw-wish-title">${escapeHtml(wish.title)}</span>
          ${meta ? `<span class="nw-wish-meta">${escapeHtml(meta)}</span>` : ""}
        </span>
        ${coverStrip(wish.missing.length ? wish.missing : wish.entries)}
        <span class="nw-wish-progress">
          <span class="nw-progress-value">${escapeHtml(progress)}</span>
          ${wish.total > 1 ? `<span class="nw-track"><span style="width:${percent}%"></span></span>` : ""}
        </span>
      </summary>
      <div class="nw-wish-body">
        ${wish.note ? `<p class="nw-wish-note">${escapeHtml(wish.note)}</p>` : ""}
        ${wish.total ? "" : `<p class="nw-warning">Esta colección todavía no tiene lanzamientos cargados.</p>`}
        ${wish.missing.length ? `<ul class="nw-pieces">${wish.missing.map((entry) => pieceRow(wish, entry)).join("")}</ul>` : ""}
        ${
          owned.length
            ? `<details class="nw-owned-box" ${disclosure(`owned:${wish.id}`)}>
                <summary>Lo que ya tenés (${owned.length})</summary>
                <ul class="nw-owned">${owned
                  .map((entry) => `<li>${escapeHtml(entry.title)} <span class="muted">· ${escapeHtml(entry.platform)}</span></li>`)
                  .join("")}</ul>
              </details>`
            : ""
        }
        <footer class="nw-wish-actions">
          ${
            wish.kind === "franchise"
              ? `<a class="btn-link btn-primary" href="./franchise-collection.html?id=${encodeURIComponent(wish.franchiseId)}">Abrir la colección</a>`
              : ""
          }
          <button class="btn-link" type="button" data-edit-wish="${escapeHtml(wish.id)}">Editar</button>
          <button class="btn-link" type="button" data-delete-wish="${escapeHtml(wish.id)}">Borrar deseo</button>
        </footer>
      </div>
    </details>`;
  }

  function filterBar() {
    if (!model.wishes.length) return "";
    const counts = { pending: model.totals.pending, fulfilled: model.totals.fulfilled, all: model.totals.wishes };
    const anyOpen = [...openKeys].some((key) => key.startsWith("section:"));
    return `<div class="nw-toolbar">
      <nav class="nw-filters pill-group" aria-label="Filtrar deseos">${FILTERS.map(
        (item) =>
          `<button class="pill${filter === item.id ? " is-active" : ""}" type="button" data-filter="${item.id}">${escapeHtml(item.label)} (${counts[item.id]})</button>`
      ).join("")}</nav>
      <button class="btn-link" type="button" data-action="${anyOpen ? "collapse-all" : "expand-all"}">${anyOpen ? "Plegar todo" : "Abrir las secciones"}</button>
    </div>`;
  }

  /** Rango de precios de una sección de consolas o controles: «USD 21 a 400». */
  function hardwareSpan(wishes) {
    const prices = wishes
      .flatMap((wish) => [wish.entries[0]?.priceRange?.low, wish.entries[0]?.priceRange?.high])
      .filter((value) => value != null);
    if (!prices.length) return "";
    const low = Math.min(...prices);
    const high = Math.max(...prices);
    return low === high ? usd(low) : `${usd(low)} a ${Number(high).toLocaleString("es-AR")}`;
  }

  function sectionMeta(section) {
    const wishes = section.wishes;
    if (!wishes.length) return section.id === "collections" ? "Ningún deseo todavía" : "";
    if (section.id === "consoles" || section.id === "accessories") {
      return [plural(wishes.length, section.unit), hardwareSpan(wishes)].filter(Boolean).join(" · ");
    }
    const missing = wishes.reduce((sum, wish) => sum + wish.missing.length, 0);
    return [
      plural(wishes.length, ["deseo", "deseos"]),
      missing ? `te ${missing === 1 ? "falta" : "faltan"} ${plural(missing, section.unit)}` : "no te falta nada"
    ].join(" · ");
  }

  function sectionStrip(section) {
    const entries =
      section.id === "consoles" || section.id === "accessories"
        ? section.wishes.map((wish) => wish.entries[0]).filter(Boolean)
        : section.wishes.flatMap((wish) => (wish.missing.length ? wish.missing : wish.entries));
    return coverStrip(entries, 6);
  }

  function sectionBody(section) {
    if (section.id === "consoles" || section.id === "accessories") {
      return wishlist
        .groupHardwareByTier(section.wishes)
        .map(
          (tier) => `<h3 class="nw-tier is-${escapeHtml(tier.id)}">${escapeHtml(tier.label)}${
            tier.detail ? ` <span class="muted">${escapeHtml(tier.detail)}</span>` : ""
          }</h3>
          <div class="nw-wishes nw-hw-grid-list">${tier.wishes.map(wishCard).join("")}</div>`
        )
        .join("");
    }
    return `${section.id === "collections" ? collectionsLinks() : ""}${
      section.wishes.length ? `<div class="nw-wishes">${section.wishes.map(wishCard).join("")}</div>` : ""
    }`;
  }

  function sectionBlock(section) {
    const meta = sectionMeta(section);
    return `<details class="nw-section is-${escapeHtml(section.id)}" ${disclosure(`section:${section.id}`)}>
      <summary class="nw-section-summary">
        <span class="nw-section-main">
          <span class="nw-section-title">${escapeHtml(section.label)}</span>
          ${meta ? `<span class="nw-section-meta">${escapeHtml(meta)}</span>` : ""}
        </span>
        ${sectionStrip(section)}
      </summary>
      <div class="nw-section-body">${sectionBody(section)}</div>
    </details>`;
  }

  function wishesSection() {
    if (!model.wishes.length) {
      return `<section class="detail-block nw-empty">
        <p>Agregá lo que de verdad querés: un juego puntual, todos los de una saga en una consola, una colección temática entera, o una consola o un control.</p>
      </section>`;
    }
    const visible = model.wishes.filter(
      (wish) =>
        (filter === "all" ? true : filter === "fulfilled" ? wish.fulfilled : !wish.fulfilled) &&
        (showReserved || wish.fulfilled || !wish.reserved)
    );
    const notice = reservedNotice();
    // Colecciones se muestra aunque esté vacía (salvo entre los cumplidos): es el camino a los trackers.
    const keepCollections = filter !== "fulfilled" && (model.franchiseOptions || []).length > 0;
    const sections = wishlist
      .groupWishesBySection(visible)
      .filter((section) => section.wishes.length || (section.id === "collections" && keepCollections));
    if (!visible.length && !sections.length) {
      return `${notice}<p class="muted nw-hint">${filter === "fulfilled" ? "Todavía no cumpliste ningún deseo." : "No te falta nada. Hora de desear algo nuevo."}</p>`;
    }
    return `${notice}<div class="nw-sections">${sections.map(sectionBlock).join("")}</div>`;
  }

  /** Lo reservado se esconde para no arruinar la sorpresa, pero se avisa que existe. */
  function reservedNotice() {
    const count = model.totals.reserved;
    if (!count) return "";
    return `<p class="nw-reserved-note">${
      showReserved
        ? `Estás viendo ${count === 1 ? "el deseo reservado" : `los ${count} deseos reservados`} como regalo.`
        : `🎁 ${count === 1 ? "Hay un deseo reservado" : `Hay ${count} deseos reservados`} como regalo y no ${
            count === 1 ? "se muestra" : "se muestran"
          }, para no arruinar la sorpresa. Antes de comprarte algo de esta lista, consultá.`
    } <button class="btn-link" type="button" data-action="toggle-reserved">${showReserved ? "Volver a esconder" : "Mostrar igual"}</button></p>`;
  }

  // --- Render y eventos --------------------------------------------------------

  function render() {
    if (error) {
      root.innerHTML = `<section class="detail-block">
        <p class="eyebrow">Nacho's Wishlist</p>
        <h1>No pudimos cargar la wishlist</h1>
        <p>${escapeHtml(error)}</p>
        <a class="btn-link" href="./index.html">Volver a la colección</a>
      </section>`;
      return;
    }
    if (!model) {
      root.innerHTML = `<p class="muted">Cargando…</p>`;
      return;
    }
    root.innerHTML = `<div class="back-link"><a href="${
      window.CollectionRepository?.getHomeHref?.() || "./index.html"
    }">← Volver a la colección</a></div>
      ${heroSection()}
      ${feedback ? `<p class="nw-feedback is-${escapeHtml(feedbackTone)}" role="status">${escapeHtml(feedback)}</p>` : ""}
      ${capPickerPanel()}
      ${surpriseBlock()}
      ${editorPanel()}
      ${filterBar()}
      ${wishesSection()}`;
    bindEvents();
  }

  const each = (selector, handler) => root.querySelectorAll(selector).forEach(handler);

  function findWish(wishId) {
    return model.wishes.find((wish) => wish.id === wishId) || null;
  }

  function findEntry(ref) {
    const [wishId, key] = String(ref || "").split("|");
    return findWish(wishId)?.entries.find((item) => item.key === key) || null;
  }

  /**
   * Crea la búsqueda y le pide una primera vuelta, para que el dueño vea algo
   * sin esperar al próximo turno del radar. Si la vuelta falla (cuota, fuente
   * caída) la búsqueda igual queda creada y corre en su turno.
   */
  async function startRadar(entry) {
    const created = await radar.createSearch(wishlist.radarSearchDraft(entry));
    if (created?.search?.canRun) await radar.runSearch(created.search.id).catch(() => null);
  }

  function bindEditorLists() {
    each("[data-pick-item]", (input) =>
      input.addEventListener("change", () => {
        const key = input.dataset.pickItem;
        if (input.checked) {
          const result = wishlist.searchGames(editor.query, model).find((item) => item.key === key);
          if (result && !editor.items.some((item) => item.key === key)) editor.items.push(result);
        } else {
          editor.items = editor.items.filter((item) => item.key !== key);
        }
        refreshEditorLists();
      })
    );
    each("[data-remove-item]", (button) =>
      button.addEventListener("click", () => {
        editor.items = editor.items.filter((item) => item.key !== button.dataset.removeItem);
        refreshEditorLists();
      })
    );
  }

  function bindEvents() {
    root.querySelector('[data-action="new-wish"]')?.addEventListener("click", () => openEditor());
    each('[data-action="surprise"]', (button) =>
      button.addEventListener("click", () => {
        surprise = wishlist.pickSurprise(model);
        render();
      })
    );
    root.querySelector('[data-action="close-surprise"]')?.addEventListener("click", () => {
      surprise = null;
      render();
    });

    if (editor) {
      each("[data-editor-kind]", (button) =>
        button.addEventListener("click", () => {
          editor.kind = button.dataset.editorKind;
          render();
        })
      );
      root.querySelector("[data-editor-query]")?.addEventListener("input", (event) => {
        editor.query = event.target.value;
        refreshEditorLists();
      });
      root.querySelector("[data-editor-franchise]")?.addEventListener("change", (event) => {
        editor.franchiseId = event.target.value;
      });
      root.querySelector("[data-editor-title]")?.addEventListener("input", (event) => {
        editor.title = event.target.value;
      });
      root.querySelector("[data-editor-note]")?.addEventListener("input", (event) => {
        editor.note = event.target.value;
      });
      each("[data-hw-field]", (field) =>
        field.addEventListener(field.tagName === "SELECT" ? "change" : "input", () => {
          editor.hardware[field.dataset.hwField] = field.value;
        })
      );
      root.querySelector('[data-action="save-wish"]')?.addEventListener("click", saveEditor);
      root.querySelector('[data-action="cancel-editor"]')?.addEventListener("click", () => {
        editor = null;
        render();
      });
      bindEditorLists();
    }

    root.querySelector('[data-action="toggle-reserved"]')?.addEventListener("click", () => {
      showReserved = !showReserved;
      render();
    });
    each("[data-hw-acquired]", (button) =>
      button.addEventListener("click", () => {
        const wish = findWish(button.dataset.hwAcquired);
        if (!wish || !window.confirm(`¿Ya tenés ${wish.title}? El deseo queda cumplido.`)) return;
        perform(
          `Marcando ${wish.title}…`,
          async () => wishlist.markHardwareAcquired(wish.id, { wishesById: model.wishesById }),
          `${wish.title} quedó cumplido.`
        );
      })
    );
    each("[data-unreserve]", (button) =>
      button.addEventListener("click", () => {
        const wish = findWish(button.dataset.unreserve);
        if (!wish || !window.confirm(`¿Quitar la reserva de ${wish.title}? Vuelve a quedar libre para regalar.`)) return;
        perform(
          "Quitando la reserva…",
          async () => wishlist.setReservation(wish.id, null, { wishesById: model.wishesById }),
          "Reserva quitada."
        );
      })
    );
    each("[data-filter]", (button) =>
      button.addEventListener("click", () => {
        filter = button.dataset.filter;
        render();
      })
    );
    // Plegar y desplegar no repinta: sólo se anota, para respetarlo en el próximo repintado.
    each("details[data-open-key]", (details) =>
      details.addEventListener("toggle", () => {
        if (details.open) openKeys.add(details.dataset.openKey);
        else openKeys.delete(details.dataset.openKey);
        const toggleAll = root.querySelector('[data-action="expand-all"], [data-action="collapse-all"]');
        if (toggleAll && details.dataset.openKey.startsWith("section:")) {
          const anyOpen = [...openKeys].some((key) => key.startsWith("section:"));
          toggleAll.dataset.action = anyOpen ? "collapse-all" : "expand-all";
          toggleAll.textContent = anyOpen ? "Plegar todo" : "Abrir las secciones";
        }
      })
    );
    root.querySelector('[data-action="expand-all"], [data-action="collapse-all"]')?.addEventListener("click", (event) => {
      if (event.currentTarget.dataset.action === "collapse-all") openKeys.clear();
      else root.querySelectorAll('details[data-open-key^="section:"]').forEach((details) => openKeys.add(details.dataset.openKey));
      render();
    });
    each("[data-edit-wish]", (button) =>
      button.addEventListener("click", () => {
        const wish = findWish(button.dataset.editWish);
        if (wish) openEditor(wish);
      })
    );
    each("[data-delete-wish]", (button) =>
      button.addEventListener("click", () => {
        const wish = findWish(button.dataset.deleteWish);
        const keeps = wish?.kind === "hardware" ? "" : " Los juegos no se tocan.";
        if (!wish || !window.confirm(`¿Borrar el deseo «${wish.title}»?${keeps}`)) return;
        perform("Borrando deseo…", async () => wishlist.deleteWish(wish.id), "Deseo borrado.");
      })
    );
    each("[data-radar-start]", (button) =>
      button.addEventListener("click", () => {
        const entry = findEntry(button.dataset.radarStart);
        if (!entry || blockedByCap({ entry, label: entry.title })) return;
        perform(
          `Poniendo al Radar a buscar ${entry.title}…`,
          async () => startRadar(entry),
          `El Radar ya busca ${entry.title}. Lo que encuentre aparece debajo.`
        );
      })
    );
    each("[data-radar-status]", (button) =>
      button.addEventListener("click", () => {
        const next = button.dataset.radarNext;
        const searchId = button.dataset.radarStatus;
        if (next === "active") {
          const search = radarSearches?.find((item) => item.id === searchId);
          if (blockedByCap({ searchId, label: search?.name || "esta búsqueda" })) return;
        }
        perform(
          next === "active" ? "Reanudando el Radar…" : "Pausando el Radar…",
          async () => radar.setStatus(searchId, next),
          next === "active" ? "El Radar volvió a buscar." : "Radar en pausa: la búsqueda queda guardada."
        );
      })
    );
    each("[data-cap-pick]", (input) =>
      input.addEventListener("change", () => {
        if (input.checked) capPicker.selected.add(input.dataset.capPick);
        else capPicker.selected.delete(input.dataset.capPick);
        render();
      })
    );
    root.querySelector('[data-action="cap-confirm"]')?.addEventListener("click", confirmCapPicker);
    root.querySelector('[data-action="cap-cancel"]')?.addEventListener("click", () => {
      capPicker = null;
      render();
    });
    each("[data-mark-owned]", (button) =>
      button.addEventListener("click", () => {
        const entry = findEntry(button.dataset.markOwned);
        if (!entry || !window.confirm(`¿Registrar ${entry.title} como tuyo en físico?`)) return;
        perform(
          `Registrando ${entry.title}…`,
          async () => wishlist.markGameOwned(entry, model.baseGamesByConsole),
          `${entry.title} quedó registrado en físico. Precio y estado se completan desde la consola.`
        );
      })
    );
  }

  async function start() {
    render();
    try {
      await reload();
    } catch (err) {
      error = err.message;
    }
    render();
  }

  start();
})();
