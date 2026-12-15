(() => {
  /**
   * Editor de Nacho's Wishlist: el panel para agregar o editar un deseo
   * (juegos, colección temática o consola/control).
   *
   * Vive aparte de `nachos-wishlist.js` sólo por tamaño. El editor guarda su
   * propio borrador; todo lo demás (el modelo, si hay una acción en curso,
   * cómo repintar, cómo guardar) se lo pasa la página al crearlo, así que no
   * lee ningún global salvo este mismo registro:
   *
   *   const editor = window.NachosWishlistEditor.create({
   *     root, wishlist, escapeHtml, openKeys, getModel, isBusy, render, perform
   *   });
   *   editor.isOpen(); editor.open(wish); editor.panel(); editor.bind();
   */
  function create({ root, wishlist, escapeHtml, openKeys, getModel, isBusy, render, perform }) {
    let editor = null;

    const each = (selector, handler) => root.querySelectorAll(selector).forEach(handler);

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
      const model = getModel();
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
      const results = wishlist.searchGames(editor.query, getModel());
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
      const franchiseOptions = getModel().franchiseOptions || [];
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
          <button class="btn-link btn-primary" type="button" data-action="save-wish"${isBusy() ? " disabled" : ""}>Guardar deseo</button>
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
        const option = (getModel().franchiseOptions || []).find((item) => item.id === editor.franchiseId);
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
          const saved = wishlist.saveWish(input, { wishesById: getModel().wishesById });
          // Que el deseo recién guardado quede a la vista, no plegado al fondo.
          openKeys.add(`section:${wishlist.wishSectionId(saved)}`);
          openKeys.add(`wish:${saved.id}`);
          editor = null;
        },
        editing ? "Deseo actualizado." : "Deseo agregado."
      );
    }

    function bindEditorLists() {
      each("[data-pick-item]", (input) =>
        input.addEventListener("change", () => {
          const key = input.dataset.pickItem;
          if (input.checked) {
            const result = wishlist.searchGames(editor.query, getModel()).find((item) => item.key === key);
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

    /** Los eventos del panel; la página lo llama después de cada repintado. */
    function bindEditor() {
      if (!editor) return;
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

    return {
      isOpen: () => Boolean(editor),
      open: openEditor,
      panel: editorPanel,
      bind: bindEditor
    };
  }

  window.NachosWishlistEditor = { create };
})();
