(() => {
  "use strict";

  const MONTHS_ES = [
    "ENERO", "FEBRERO", "MARZO", "ABRIL", "MAYO", "JUNIO",
    "JULIO", "AGOSTO", "SEPTIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE"
  ];

  const FOLDER_PALETTE = [
    "#4285F4", // Azul Google
    "#0F9D58", // Verde Google
    "#F4B400", // Amarillo Google
    "#DB4437", // Rojo Google
    "#A142F4", // Púrpura
    "#00ACC1", // Cian
    "#FA7B17", // Naranja
    "#E52592"  // Rosa
  ];

  const DATE_REGEX = /^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})$/;

  const state = {
    spreadsheetId: null,
    tabs: [],
    openFolderId: null,
    barCollapsed: false,
    hideNativeGrouped: false,
    customFolders: [],
    folderOverrides: {},
    folderOrder: [],
    folderParents: {},
    barLocked: false,
    lastSignature: "",
    lastContextTabName: null
  };

  let barEl = null;
  let popoverEl = null;
  let modalEl = null;
  let submenuEl = null;
  let submenuHideTimer = null;
  let observer = null;
  let debounceTimer = null;
  let dragFolderId = null;
  const expandedFolders = new Set();

  /* =========================================================================
     UTILIDADES DE URL Y ALMACENAMIENTO
     ========================================================================= */

  function getSpreadsheetId() {
    const match = window.location.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    return match ? match[1] : "default_sheet";
  }

  function getStorageKey() {
    return `gsf_state_${state.spreadsheetId}`;
  }

  function loadState() {
    return new Promise((resolve) => {
      if (!chrome?.storage?.local) {
        resolve();
        return;
      }
      const key = getStorageKey();
      chrome.storage.local.get([key], (result) => {
        const saved = result[key];
        if (saved) {
          state.openFolderId = saved.openFolderId ?? null;
          state.barCollapsed = Boolean(saved.barCollapsed);
          state.hideNativeGrouped = Boolean(saved.hideNativeGrouped);
          state.customFolders = Array.isArray(saved.customFolders) ? saved.customFolders : [];
          state.folderOverrides =
            saved.folderOverrides && typeof saved.folderOverrides === "object"
              ? saved.folderOverrides
              : {};
          state.folderOrder = Array.isArray(saved.folderOrder) ? saved.folderOrder.filter(id => typeof id === "string") : [];
          state.folderParents = saved.folderParents && typeof saved.folderParents === "object" && !Array.isArray(saved.folderParents) ? saved.folderParents : {};
          state.barLocked = Boolean(saved.barLocked);
        }
        resolve();
      });
    });
  }

  function saveState() {
    if (!chrome?.storage?.local) return;
    const key = getStorageKey();
    const payload = {
      openFolderId: state.openFolderId,
      barCollapsed: state.barCollapsed,
      hideNativeGrouped: state.hideNativeGrouped,
      customFolders: state.customFolders,
      folderOverrides: state.folderOverrides,
      folderOrder: state.folderOrder,
      folderParents: state.folderParents,
      barLocked: state.barLocked
    };
    chrome.storage.local.set({ [key]: payload });
  }

  /* =========================================================================
     LECTURA DEL DOM DE GOOGLE SHEETS Y AGRUPACIÓN
     ========================================================================= */

  function parseDateTabName(name) {
    const trimmed = name.trim();
    const match = trimmed.match(DATE_REGEX);
    if (!match) return null;

    const day = parseInt(match[1], 10);
    const month = parseInt(match[2], 10);
    const year = parseInt(match[3], 10);

    if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1900 || year > 2100) {
      return null;
    }

    return {
      day,
      month,
      year,
      folderKey: `auto_${year}_${String(month).padStart(2, "0")}`,
      folderLabel: `${MONTHS_ES[month - 1]} ${year}`,
      sortValue: year * 10000 + month * 100 + day
    };
  }

  function getColorForAutoFolder(year, month) {
    const index = (year * 12 + (month - 1)) % FOLDER_PALETTE.length;
    return FOLDER_PALETTE[index];
  }

  function scanNativeTabs() {
    const tabNodes = Array.from(document.querySelectorAll(".docs-sheet-tab"));
    if (tabNodes.length === 0) return [];

    return tabNodes
      .map((node) => {
        const nameEl = node.querySelector(".docs-sheet-tab-name");
        const name = nameEl ? nameEl.textContent.trim() : node.textContent.trim();
        const isActive = node.classList.contains("docs-sheet-active-tab");
        return {
          name,
          element: node,
          isActive,
          dateInfo: parseDateTabName(name)
        };
      })
      .filter((t) => t.name.length > 0);
  }

  function buildFolderModel() {
    const assignedManually = new Set();

    const customGroups = state.customFolders.map((cf) => {
      const matchedTabs = state.tabs.filter((t) => cf.tabNames.includes(t.name));
      matchedTabs.forEach((t) => assignedManually.add(t.name));
      return {
        id: cf.id,
        label: cf.name.toUpperCase(),
        rawName: cf.name,
        color: cf.color || FOLDER_PALETTE[0],
        isCustom: true,
        tabs: matchedTabs,
        hasActiveTab: matchedTabs.some((t) => t.isActive)
      };
    });

    const autoExtraByTab = new Map();
    Object.entries(state.folderOverrides).forEach(([folderId, ov]) => {
      if (folderId.startsWith("auto_") && Array.isArray(ov.extraTabs)) {
        ov.extraTabs.forEach((tabName) => {
          if (!assignedManually.has(tabName)) {
            autoExtraByTab.set(tabName, folderId);
          }
        });
      }
    });

    const fixedTabs = [];
    const autoFolderMap = new Map();

    const ensureAutoFolder = (folderKey, year, month, defaultLabel) => {
      if (!autoFolderMap.has(folderKey)) {
        const ov = state.folderOverrides[folderKey] || {};
        const displayName = ov.name && ov.name.trim() ? ov.name.trim() : defaultLabel;
        autoFolderMap.set(folderKey, {
          id: folderKey,
          label: displayName.toUpperCase(),
          rawName: displayName,
          defaultName: defaultLabel,
          year,
          month,
          color: ov.color || getColorForAutoFolder(year, month),
          isCustom: false,
          tabs: [],
          hasActiveTab: false
        });
      }
      return autoFolderMap.get(folderKey);
    };

    for (const tab of state.tabs) {
      if (assignedManually.has(tab.name)) continue;

      if (tab.dateInfo) {
        const { folderKey, folderLabel, year, month } = tab.dateInfo;
        const folder = ensureAutoFolder(folderKey, year, month, folderLabel);
        folder.tabs.push(tab);
        if (tab.isActive) folder.hasActiveTab = true;
      } else if (autoExtraByTab.has(tab.name)) {
        const targetKey = autoExtraByTab.get(tab.name);
        const parts = targetKey.split("_");
        const year = parseInt(parts[1], 10) || new Date().getFullYear();
        const month = parseInt(parts[2], 10) || 1;
        const defaultLabel = `${MONTHS_ES[month - 1] || "MES"} ${year}`;
        const folder = ensureAutoFolder(targetKey, year, month, defaultLabel);
        folder.tabs.push(tab);
        if (tab.isActive) folder.hasActiveTab = true;
      } else {
        fixedTabs.push(tab);
      }
    }

    // Conservar carpetas mensuales sin hojas propias si alojan subcarpetas existentes.
    const liveIds = new Set([...autoFolderMap.keys(), ...customGroups.map(f => f.id)]);
    for (const id of liveIds) {
      const parent = state.folderParents[id];
      const match = typeof parent === "string" && parent.match(/^auto_(\d{4})_(0[1-9]|1[0-2])$/);
      if (match && !liveIds.has(parent)) {
        const year = Number(match[1]), month = Number(match[2]);
        ensureAutoFolder(parent, year, month, `${MONTHS_ES[month - 1]} ${year}`);
        liveIds.add(parent);
      }
    }

    const autoGroups = Array.from(autoFolderMap.values())
      .sort((a, b) => (a.year - b.year) || (a.month - b.month))
      .map((folder) => {
        folder.tabs.sort((a, b) => {
          const valA = a.dateInfo ? a.dateInfo.sortValue : Number.MAX_SAFE_INTEGER;
          const valB = b.dateInfo ? b.dateInfo.sortValue : Number.MAX_SAFE_INTEGER;
          return valA - valB || a.name.localeCompare(b.name);
        });
        return folder;
      });

    const rank = new Map(state.folderOrder.map((id, index) => [id, index]));
    const folders = [...autoGroups, ...customGroups].sort((a, b) =>
      (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity)
    );
    const byId = new Map(folders.map(f => [f.id, f]));
    // Rechazar ciclos incluso si una configuración antigua o dañada los contiene.
    for (const folder of folders) {
      const parent = state.folderParents[folder.id];
      const seen = new Set([folder.id]);
      let cursor = parent;
      while (cursor && byId.has(cursor) && !seen.has(cursor)) {
        seen.add(cursor);
        cursor = state.folderParents[cursor];
      }
      folder.parentId = byId.has(parent) && !seen.has(cursor) ? parent : null;
      folder.children = [];
    }
    const roots = [];
    for (const folder of folders) {
      if (folder.parentId) byId.get(folder.parentId).children.push(folder);
      else roots.push(folder);
    }
    function summarize(folder) {
      const names = new Set(folder.tabs.map(t => t.name));
      for (const child of folder.children) {
        for (const name of summarize(child)) names.add(name);
        folder.hasActiveTab ||= child.hasActiveTab;
      }
      folder.totalTabs = names.size;
      return names;
    }
    roots.forEach(summarize);
    return { fixedTabs, folders, roots, byId };
  }

  function isValidParent(sourceId, parentId, model) {
    if (!model.byId.has(sourceId)) return false;
    if (parentId === null) return true;
    if (!model.byId.has(parentId)) return false;
    for (let cursor = parentId; cursor; cursor = model.byId.get(cursor)?.parentId) {
      if (cursor === sourceId) return false;
    }
    return true;
  }

  function moveFolder(sourceId, targetId, mode) {
    if (state.barLocked) return false;
    const model = buildFolderModel();
    if (!model.byId.has(sourceId) || sourceId === targetId) return false;
    const target = model.byId.get(targetId);
    if (mode !== "root" && !target) return false;
    const parent = mode === "root" ? null : mode === "inside" ? targetId : target.parentId;
    if (!isValidParent(sourceId, parent, model)) return false;
    const ids = model.folders.map(f => f.id).filter(id => id !== sourceId);
    let index = ids.length;
    if (mode === "before" || mode === "after") {
      index = ids.indexOf(targetId) + (mode === "after" ? 1 : 0);
    } else if (mode === "inside") {
      const children = target.children.filter(f => f.id !== sourceId);
      index = children.length ? ids.indexOf(children[children.length - 1].id) + 1 : ids.indexOf(targetId) + 1;
    }
    ids.splice(index, 0, sourceId);
    state.folderOrder = [...ids, ...state.folderOrder.filter(id => !model.byId.has(id))];
    if (parent) state.folderParents[sourceId] = parent;
    else delete state.folderParents[sourceId];
    if (parent) expandedFolders.add(parent);
    const updated = buildFolderModel();
    if (state.openFolderId && !updated.roots.some(f => f.id === state.openFolderId)) state.openFolderId = null;
    return true;
  }

  function clearDragIndicators() {
    document.querySelectorAll(".gsf-drop-before, .gsf-drop-after, .gsf-drop-inside, .gsf-dragging").forEach(el => {
      el.classList.remove("gsf-drop-before", "gsf-drop-after", "gsf-drop-inside", "gsf-dragging");
    });
  }

  function bindFolderDrag(element, folder, vertical = false) {
    element.draggable = !state.barLocked;
    if (state.barLocked) return;
    function dropMode(event) {
      const rect = element.getBoundingClientRect();
      const ratio = vertical ? (event.clientY - rect.top) / Math.max(1, rect.height) :
        (event.clientX - rect.left) / Math.max(1, rect.width);
      return ratio < 0.25 ? "before" : ratio > 0.75 ? "after" : "inside";
    }
    function allowed(mode) {
      if (state.barLocked || !dragFolderId || dragFolderId === folder.id) return false;
      const model = buildFolderModel();
      const target = model.byId.get(folder.id);
      return Boolean(target && isValidParent(dragFolderId, mode === "inside" ? folder.id : target.parentId, model));
    }
    element.addEventListener("dragstart", event => {
      if (state.barLocked || !event.dataTransfer) { event.preventDefault(); return; }
      event.stopPropagation();
      dragFolderId = folder.id;
      element.classList.add("gsf-dragging");
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-gsf-folder", folder.id);
    });
    element.addEventListener("dragover", event => {
      const mode = dropMode(event);
      if (!allowed(mode)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      element.classList.remove("gsf-drop-before", "gsf-drop-after", "gsf-drop-inside");
      element.classList.add(`gsf-drop-${mode}`);
    });
    element.addEventListener("dragleave", event => {
      if (!(event.relatedTarget instanceof Node) || !element.contains(event.relatedTarget)) element.classList.remove("gsf-drop-before", "gsf-drop-after", "gsf-drop-inside");
    });
    element.addEventListener("drop", event => {
      const mode = dropMode(event);
      if (!allowed(mode)) return;
      event.preventDefault();
      event.stopPropagation();
      const source = dragFolderId;
      dragFolderId = null;
      clearDragIndicators();
      if (moveFolder(source, folder.id, mode)) {
        saveState();
        renderBar();
      }
    });
    element.addEventListener("dragend", () => {
      if (!dragFolderId) return;
      dragFolderId = null;
      clearDragIndicators();
      syncAndRender(false);
    });
  }

  function folderPath(folder, model) {
    const labels = [folder.label];
    for (let parent = folder.parentId; parent; parent = model.byId.get(parent)?.parentId) {
      labels.unshift(model.byId.get(parent).label);
    }
    return labels.join(" / ");
  }

  function deleteCustomFolder(folder) {
    if (state.barLocked || !folder.isCustom) return;
    const model = buildFolderModel();
    const current = model.byId.get(folder.id);
    if (!current) return;
    // Eliminar solo el contenedor; conservar sus subcarpetas y hojas.
    for (const child of current.children) {
      if (current.parentId) state.folderParents[child.id] = current.parentId;
      else delete state.folderParents[child.id];
    }
    // También rescatar subcarpetas temporalmente ausentes.
    for (const [id, parent] of Object.entries(state.folderParents)) {
      if (parent !== folder.id) continue;
      if (current.parentId) state.folderParents[id] = current.parentId;
      else delete state.folderParents[id];
    }
    delete state.folderParents[folder.id];
    state.folderOrder = state.folderOrder.filter(id => id !== folder.id);
    state.customFolders = state.customFolders.filter(f => f.id !== folder.id);
    expandedFolders.delete(folder.id);
    if (state.openFolderId === folder.id) state.openFolderId = null;
    saveState();
    renderBar();
  }

  function assignTabToFolder(tabName, folderId) {
    if (state.barLocked) return;
    state.customFolders.forEach((cf) => {
      cf.tabNames = cf.tabNames.filter((n) => n !== tabName);
    });

    Object.values(state.folderOverrides).forEach((ov) => {
      if (Array.isArray(ov.extraTabs)) {
        ov.extraTabs = ov.extraTabs.filter((n) => n !== tabName);
      }
    });

    if (!folderId) {
      saveState();
      renderBar();
      return;
    }

    const custom = state.customFolders.find((cf) => cf.id === folderId);
    if (custom) {
      if (!custom.tabNames.includes(tabName)) {
        custom.tabNames.push(tabName);
      }
    } else if (folderId.startsWith("auto_")) {
      if (!state.folderOverrides[folderId]) {
        state.folderOverrides[folderId] = {};
      }
      if (!Array.isArray(state.folderOverrides[folderId].extraTabs)) {
        state.folderOverrides[folderId].extraTabs = [];
      }
      if (!state.folderOverrides[folderId].extraTabs.includes(tabName)) {
        state.folderOverrides[folderId].extraTabs.push(tabName);
      }
    }

    saveState();
    renderBar();
  }

  function applyNativeTabVisibility(folders) {
    const groupedNames = new Set();
    folders.forEach((f) => f.tabs.forEach((t) => groupedNames.add(t.name)));

    state.tabs.forEach((tab) => {
      if (state.hideNativeGrouped && groupedNames.has(tab.name) && !tab.isActive) {
        tab.element.classList.add("gsf-native-hidden");
      } else {
        tab.element.classList.remove("gsf-native-hidden");
      }
    });
  }

  /* =========================================================================
     SIMULACIÓN DE CLIC EN PESTAÑA NATIVA DE GOOGLE SHEETS
     ========================================================================= */

  function activateNativeTab(tabName) {
    const target = state.tabs.find((t) => t.name === tabName);
    if (!target || !target.element) return;

    const el = target.element;
    const caption = el.querySelector(".docs-sheet-tab-caption") || el;

    const eventOpts = {
      bubbles: true,
      cancelable: true,
      view: window,
      button: 0
    };

    caption.dispatchEvent(new MouseEvent("mousedown", eventOpts));
    caption.dispatchEvent(new MouseEvent("mouseup", eventOpts));
    caption.dispatchEvent(new MouseEvent("click", eventOpts));

    el.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    setTimeout(() => syncAndRender(true), 120);
  }

  /* =========================================================================
     ICONOS SVG (MATERIAL DESIGN)
     ========================================================================= */

  function createSvgIcon(type, color = "currentColor") {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");

    const path = document.createElementNS(ns, "path");
    path.setAttribute("fill", color);

    const paths = {
      folder: "M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z",
      plus: "M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z",
      chevronLeft: "M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z",
      chevronRight: "M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z",
      eye: "M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z",
      eyeOff: "M12 7c2.76 0 5 2.24 5 5 0 .65-.13 1.26-.36 1.83l2.92 2.92c1.51-1.26 2.7-2.89 3.43-4.75-1.73-4.39-6-7.5-11-7.5-1.4 0-2.74.25-3.98.7l2.16 2.16C10.74 7.13 11.35 7 12 7zM2 4.27l2.28 2.28.46.46C3.08 8.3 1.78 10.02 1 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l.42.42L19.73 22 21 20.73 3.27 3 2 4.27zM7.53 9.8l1.55 1.55c-.05.21-.08.43-.08.65 0 1.66 1.34 3 3 3 .22 0 .44-.03.65-.08l1.55 1.55c-.67.33-1.41.53-2.2.53-2.76 0-5-2.24-5-5 0-.79.2-1.53.53-2.2zm4.31-.78l3.15 3.15.02-.16c0-1.66-1.34-3-3-3l-.17.01z",
      sheet: "M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 16H5V5h14v14zM7 7h10v2H7V7zm0 4h10v2H7v-2zm0 4h7v2H7v-2z",
      trash: "M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z",
      edit: "M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34a.9959.9959 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z",
      check: "M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z",
      lock: "M18 8h-1V6a5 5 0 0 0-10 0v2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2zM9 6a3 3 0 0 1 6 0v2H9zm3 11a2 2 0 1 1 0-4 2 2 0 0 1 0 4z",
      unlock: "M18 8H9V6a3 3 0 0 1 6 0h2a5 5 0 0 0-10 0v2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2zm-6 9a2 2 0 1 1 0-4 2 2 0 0 1 0 4z"
    };

    path.setAttribute("d", paths[type] || paths.folder);
    svg.appendChild(path);
    return svg;
  }

  /* =========================================================================
     CREACIÓN Y RENDERIZADO DE LA INTERFAZ
     ========================================================================= */

  function ensureUIContainers() {
    if (!barEl) {
      barEl = document.createElement("div");
      barEl.id = "gsf-bottom-bar";
      barEl.setAttribute("role", "navigation");
      barEl.setAttribute("aria-label", "Carpetas de pestañas de Google Sheets");
      document.body.appendChild(barEl);
    }

    if (!popoverEl) {
      popoverEl = document.createElement("div");
      popoverEl.id = "gsf-folder-popover";
      popoverEl.className = "gsf-popover-hidden";
      document.body.appendChild(popoverEl);
    }

    if (!modalEl) {
      modalEl = document.createElement("div");
      modalEl.id = "gsf-modal-backdrop";
      modalEl.className = "gsf-modal-hidden";
      document.body.appendChild(modalEl);
    }

    if (!submenuEl) {
      submenuEl = document.createElement("div");
      submenuEl.id = "gsf-context-submenu";
      submenuEl.className = "gsf-submenu-hidden";
      submenuEl.addEventListener("mouseenter", () => clearTimeout(submenuHideTimer));
      submenuEl.addEventListener("mouseleave", () => scheduleHideSubmenu());
      document.body.appendChild(submenuEl);
    }
  }

  function updateLayoutOffset() {
    if (state.barCollapsed) {
      document.body.classList.remove("gsf-bar-expanded");
      document.body.classList.add("gsf-bar-collapsed");
    } else {
      document.body.classList.add("gsf-bar-expanded");
      document.body.classList.remove("gsf-bar-collapsed");
    }
  }

  function renderBar() {
    ensureUIContainers();
    updateLayoutOffset();

    const { fixedTabs, folders, roots } = buildFolderModel();
    applyNativeTabVisibility(folders);
    barEl.classList.toggle("gsf-locked", state.barLocked);

    // Mantener la posición horizontal al reconstruir la barra.
    const previousScrollLeft = barEl.querySelector(".gsf-scroll-area")?.scrollLeft || 0;
    barEl.innerHTML = "";

    if (state.barCollapsed) {
      barEl.classList.add("gsf-collapsed");
      const expandBtn = document.createElement("button");
      expandBtn.type = "button";
      expandBtn.className = "gsf-expand-fab";
      expandBtn.title = "Mostrar barra de carpetas";
      expandBtn.appendChild(createSvgIcon("folder", "#1a73e8"));
      const text = document.createElement("span");
      text.textContent = `Carpetas (${folders.length})`;
      expandBtn.appendChild(text);
      expandBtn.appendChild(createSvgIcon("chevronRight", "#5f6368"));
      expandBtn.addEventListener("click", () => {
        state.barCollapsed = false;
        saveState();
        renderBar();
      });
      barEl.appendChild(expandBtn);
      closePopover(false);
      return;
    }

    barEl.classList.remove("gsf-collapsed");

    const scrollArea = document.createElement("div");
    scrollArea.className = "gsf-scroll-area";

    if (fixedTabs.length > 0) {
      const fixedSection = document.createElement("div");
      fixedSection.className = "gsf-fixed-section";

      fixedTabs.forEach((tab) => {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = `gsf-fixed-tab${tab.isActive ? " gsf-active" : ""}`;
        chip.title = tab.name;

        const icon = createSvgIcon("sheet", tab.isActive ? "#1a73e8" : "#5f6368");
        icon.classList.add("gsf-fixed-icon");

        const label = document.createElement("span");
        label.textContent = tab.name;

        chip.appendChild(icon);
        chip.appendChild(label);
        chip.addEventListener("click", () => {
          closePopover(true);
          activateNativeTab(tab.name);
        });

        fixedSection.appendChild(chip);
      });

      scrollArea.appendChild(fixedSection);

      if (folders.length > 0) {
        const divider = document.createElement("div");
        divider.className = "gsf-divider";
        scrollArea.appendChild(divider);
      }
    }

    const foldersContainer = document.createElement("div");
    foldersContainer.className = "gsf-folders-list";

    roots.forEach((folder) => {
      const isOpen = state.openFolderId === folder.id;
      const pill = document.createElement("button");
      pill.type = "button";
      pill.className = "gsf-folder-pill";
      pill.dataset.folderId = folder.id;
      pill.title = state.barLocked ? "Clic para abrir • Barra bloqueada" : "Clic para abrir • Arrastra a los bordes para ordenar o al centro para anidar • Clic derecho para editar";
      bindFolderDrag(pill, folder);

      if (isOpen) pill.classList.add("gsf-open");
      if (folder.hasActiveTab) pill.classList.add("gsf-has-active");

      const folderIcon = createSvgIcon("folder", folder.color);
      folderIcon.classList.add("gsf-folder-icon");

      const titleSpan = document.createElement("span");
      titleSpan.className = "gsf-folder-title";
      titleSpan.textContent = folder.label;

      const badge = document.createElement("span");
      badge.className = "gsf-folder-badge";
      badge.textContent = String(folder.totalTabs);

      pill.appendChild(folderIcon);
      pill.appendChild(titleSpan);
      pill.appendChild(badge);

      pill.addEventListener("click", (e) => {
        e.stopPropagation();
        if (state.openFolderId === folder.id) {
          closePopover(true);
        } else {
          state.openFolderId = folder.id;
          saveState();
          // renderBar abre el menú usando la nueva píldora conectada al DOM.
          renderBar();
        }
      });

      pill.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (state.barLocked) return;
        closePopover(true);
        openFolderEditorModal(folder);
      });

      foldersContainer.appendChild(pill);
    });

    scrollArea.appendChild(foldersContainer);
    barEl.appendChild(scrollArea);

    const actionsArea = document.createElement("div");
    actionsArea.className = "gsf-actions-area";

    const eyeBtn = document.createElement("button");
    eyeBtn.type = "button";
    eyeBtn.className = `gsf-icon-btn${state.hideNativeGrouped ? " gsf-icon-btn-active" : ""}`;
    eyeBtn.title = state.hideNativeGrouped
      ? "Mostrar todas las pestañas en la barra nativa"
      : "Ocultar en la barra nativa las pestañas ya agrupadas";
    eyeBtn.appendChild(
      createSvgIcon(
        state.hideNativeGrouped ? "eyeOff" : "eye",
        state.hideNativeGrouped ? "#1a73e8" : "#5f6368"
      )
    );
    eyeBtn.addEventListener("click", () => {
      state.hideNativeGrouped = !state.hideNativeGrouped;
      saveState();
      renderBar();
    });

    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "gsf-add-folder-btn";
    addBtn.title = state.barLocked ? "Desbloquea la barra para crear carpetas" : "Crear carpeta personalizada";
    addBtn.disabled = state.barLocked;
    addBtn.appendChild(createSvgIcon("plus", "#5f6368"));
    addBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      closePopover(true);
      openFolderEditorModal(null);
    });

    const lockBtn = document.createElement("button");
    lockBtn.type = "button";
    lockBtn.className = `gsf-icon-btn gsf-lock-btn${state.barLocked ? " gsf-icon-btn-active" : ""}`;
    lockBtn.title = state.barLocked ? "Desbloquear organización de carpetas" : "Bloquear organización de carpetas";
    lockBtn.setAttribute("aria-label", lockBtn.title);
    lockBtn.setAttribute("aria-pressed", String(state.barLocked));
    lockBtn.appendChild(createSvgIcon(state.barLocked ? "lock" : "unlock", state.barLocked ? "#1a73e8" : "#5f6368"));
    lockBtn.addEventListener("click", () => {
      state.barLocked = !state.barLocked;
      dragFolderId = null;
      clearDragIndicators();
      closeCustomFolderModal();
      hideSubmenu();
      document.querySelectorAll(".gsf-native-menu-sep, .gsf-native-menu-item").forEach(el => el.remove());
      saveState();
      renderBar();
    });

    const collapseBtn = document.createElement("button");
    collapseBtn.type = "button";
    collapseBtn.className = "gsf-collapse-btn";
    collapseBtn.title = "Contraer barra de carpetas";
    collapseBtn.appendChild(createSvgIcon("chevronLeft", "#5f6368"));
    collapseBtn.addEventListener("click", () => {
      state.barCollapsed = true;
      saveState();
      renderBar();
    });

    actionsArea.appendChild(eyeBtn);
    actionsArea.appendChild(addBtn);
    actionsArea.appendChild(lockBtn);
    actionsArea.appendChild(collapseBtn);
    barEl.appendChild(actionsArea);
    scrollArea.scrollLeft = previousScrollLeft;
    scrollArea.addEventListener("scroll", () => {
      if (!state.openFolderId) return;
      const anchor = barEl.querySelector(`.gsf-folder-pill[data-folder-id="${CSS.escape(state.openFolderId)}"]`);
      if (!anchor) return;
      const bounds = scrollArea.getBoundingClientRect();
      const rect = anchor.getBoundingClientRect();
      if (rect.right <= bounds.left || rect.left >= bounds.right) {
        closePopover(true);
      } else {
        positionFolderPopover(anchor);
      }
    }, { passive: true });

    if (state.openFolderId) {
      const openFolder = roots.find((f) => f.id === state.openFolderId);
      const anchorPill = barEl.querySelector(`.gsf-folder-pill[data-folder-id="${CSS.escape(state.openFolderId)}"]`);
      if (openFolder && anchorPill) {
        openPopoverForFolder(openFolder, anchorPill);
      } else {
        closePopover(false);
      }
    } else {
      closePopover(false);
    }
  }

  /* =========================================================================
     POPOVER DESPLEGABLE DE CARPETA
     ========================================================================= */

  function openPopoverForFolder(folder, anchorEl) {
    ensureUIContainers();
    const previousList = popoverEl.querySelector(".gsf-popover-list");
    const previousTop = popoverEl.dataset.folderId === folder.id ? previousList?.scrollTop || 0 : 0;
    popoverEl.dataset.folderId = folder.id;
    popoverEl.innerHTML = "";

    const header = document.createElement("div");
    header.className = "gsf-popover-header";

    const headerTitleWrap = document.createElement("div");
    headerTitleWrap.className = "gsf-popover-title-wrap";
    const hIcon = createSvgIcon("folder", folder.color);
    hIcon.classList.add("gsf-popover-folder-icon");
    const hTitle = document.createElement("span");
    hTitle.className = "gsf-popover-title";
    hTitle.textContent = folder.label;
    headerTitleWrap.appendChild(hIcon);
    headerTitleWrap.appendChild(hTitle);
    header.appendChild(headerTitleWrap);

    const customActions = document.createElement("div");
    customActions.className = "gsf-popover-custom-actions";

    if (!state.barLocked) {
    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "gsf-mini-action";
    editBtn.title = "Editar nombre y color";
    editBtn.appendChild(createSvgIcon("edit", "#5f6368"));
    editBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      closePopover(true);
      openFolderEditorModal(folder);
    });
    customActions.appendChild(editBtn);

    if (folder.isCustom) {
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "gsf-mini-action gsf-mini-danger";
      delBtn.title = "Eliminar carpeta";
      delBtn.appendChild(createSvgIcon("trash", "#d93025"));
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        deleteCustomFolder(folder);
      });
      customActions.appendChild(delBtn);
    }

    }
    header.appendChild(customActions);
    popoverEl.appendChild(header);

    const list = document.createElement("div");
    list.className = "gsf-popover-list";

    appendFolderContents(list, folder);
    popoverEl.appendChild(list);
    list.scrollTop = previousTop;

    popoverEl.classList.remove("gsf-popover-hidden");
    popoverEl.classList.add("gsf-popover-visible");
    positionFolderPopover(anchorEl);
  }

  function appendFolderContents(list, folder) {
    for (const child of folder.children) {
      const row = document.createElement("div");
      row.className = "gsf-child-row";
      const button = document.createElement("button");
      button.type = "button";
      button.className = `gsf-popover-item gsf-child-folder${child.hasActiveTab ? " gsf-active" : ""}`;
      const open = expandedFolders.has(child.id);
      button.setAttribute("aria-expanded", String(open));
      button.title = state.barLocked ? "Abrir subcarpeta" : "Abrir • Arrastra para ordenar o anidar • Clic derecho para editar";
      const icon = createSvgIcon("folder", child.color);
      icon.classList.add("gsf-folder-icon");
      const label = document.createElement("span");
      label.className = "gsf-item-name";
      label.textContent = child.label;
      const badge = document.createElement("span");
      badge.className = "gsf-folder-badge";
      badge.textContent = String(child.totalTabs);
      const chevron = createSvgIcon("chevronRight", "#5f6368");
      chevron.classList.add("gsf-child-chevron");
      if (open) chevron.classList.add("gsf-child-expanded");
      button.append(icon, label, badge, chevron);
      button.addEventListener("click", event => {
        event.stopPropagation();
        if (expandedFolders.has(child.id)) expandedFolders.delete(child.id);
        else expandedFolders.add(child.id);
        renderBar();
      });
      button.addEventListener("contextmenu", event => {
        event.preventDefault();
        event.stopPropagation();
        if (!state.barLocked) openFolderEditorModal(child);
      });
      bindFolderDrag(row, child, true);
      row.appendChild(button);
      if (!state.barLocked) {
        const edit = document.createElement("button");
        edit.type = "button";
        edit.className = "gsf-mini-action";
        edit.title = "Editar o mover subcarpeta";
        edit.appendChild(createSvgIcon("edit", "#5f6368"));
        edit.addEventListener("click", event => {
          event.stopPropagation();
          openFolderEditorModal(child);
        });
        row.appendChild(edit);
        if (child.isCustom) {
          const remove = document.createElement("button");
          remove.type = "button";
          remove.className = "gsf-mini-action gsf-mini-danger";
          remove.title = "Eliminar subcarpeta sin borrar hojas";
          remove.appendChild(createSvgIcon("trash", "#d93025"));
          remove.addEventListener("click", event => {
            event.stopPropagation();
            deleteCustomFolder(child);
          });
          row.appendChild(remove);
        }
      }
      list.appendChild(row);
      if (open) {
        const nested = document.createElement("div");
        nested.className = "gsf-child-content";
        appendFolderContents(nested, child);
        list.appendChild(nested);
      }
    }
    if (folder.tabs.length === 0 && folder.children.length === 0) {
      const empty = document.createElement("div");
      empty.className = "gsf-popover-empty";
      empty.textContent = "Sin pestañas asignadas";
      list.appendChild(empty);
    } else {
      folder.tabs.forEach((tab) => {
        const item = document.createElement("button");
        item.type = "button";
        item.className = `gsf-popover-item${tab.isActive ? " gsf-active" : ""}`;

        const dot = document.createElement("span");
        dot.className = "gsf-item-dot";
        dot.style.backgroundColor = tab.isActive ? "#1a73e8" : folder.color;

        const nameSpan = document.createElement("span");
        nameSpan.className = "gsf-item-name";
        nameSpan.textContent = tab.name;

        item.appendChild(dot);
        item.appendChild(nameSpan);

        item.addEventListener("click", (e) => {
          e.stopPropagation();
          activateNativeTab(tab.name);
        });

        list.appendChild(item);
      });
    }

  }

  function positionFolderPopover(anchorEl) {
    if (!anchorEl.isConnected) return;
    const rect = anchorEl.getBoundingClientRect();
    const viewportMargin = 12;
    const availableWidth = Math.max(0, window.innerWidth - viewportMargin * 2);
    popoverEl.style.maxHeight = `${Math.max(0, Math.min(340, rect.top - 20))}px`;
    popoverEl.style.maxWidth = `${Math.min(300, availableWidth)}px`;
    popoverEl.style.minWidth = `${Math.min(Math.max(220, rect.width), availableWidth)}px`;

    // Centrar el menú encima de la carpeta sin salir de la pantalla.
    const centeredLeft = rect.left + (rect.width - popoverEl.offsetWidth) / 2;
    const maxLeft = Math.max(viewportMargin, window.innerWidth - popoverEl.offsetWidth - viewportMargin);
    const left = Math.max(viewportMargin, Math.min(centeredLeft, maxLeft));

    popoverEl.style.left = `${left}px`;
    popoverEl.style.bottom = `${window.innerHeight - rect.top + 8}px`;
    popoverEl.style.transformOrigin = "bottom center";
  }

  function closePopover(shouldSave) {
    if (popoverEl) {
      popoverEl.classList.remove("gsf-popover-visible");
      popoverEl.classList.add("gsf-popover-hidden");
    }
    if (state.openFolderId !== null) {
      state.openFolderId = null;
      if (shouldSave) saveState();
      if (barEl) {
        barEl.querySelectorAll(".gsf-folder-pill.gsf-open").forEach((el) => {
          el.classList.remove("gsf-open");
        });
      }
    }
  }

  /* =========================================================================
     MODAL PARA CREAR / EDITAR CUALQUIER CARPETA
     ========================================================================= */

  function openFolderEditorModal(folderToEdit, preselectedTabName = null) {
    if (state.barLocked) return;
    ensureUIContainers();
    modalEl.innerHTML = "";

    const isEditing = Boolean(folderToEdit);
    const isCustom = !isEditing || folderToEdit.isCustom;
    const customRecord = isEditing && isCustom
      ? state.customFolders.find((c) => c.id === folderToEdit.id)
      : null;

    const dialog = document.createElement("div");
    dialog.className = "gsf-modal-dialog";
    dialog.addEventListener("click", (e) => e.stopPropagation());

    const title = document.createElement("h3");
    title.className = "gsf-modal-title";
    title.textContent = isEditing ? "Editar carpeta" : "Nueva carpeta personalizada";
    dialog.appendChild(title);

    const nameLabel = document.createElement("label");
    nameLabel.className = "gsf-field-label";
    nameLabel.textContent = "Nombre de la carpeta";
    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.className = "gsf-text-input";
    nameInput.placeholder = "Ej: Reportes, Pendientes, Clientes...";
    nameInput.value = isEditing ? (folderToEdit.rawName || folderToEdit.label) : "";
    dialog.appendChild(nameLabel);
    dialog.appendChild(nameInput);

    const colorLabel = document.createElement("label");
    colorLabel.className = "gsf-field-label";
    colorLabel.textContent = "Color de la carpeta";
    const colorRow = document.createElement("div");
    colorRow.className = "gsf-color-picker";

    let selectedColor = isEditing ? folderToEdit.color : FOLDER_PALETTE[0];
    FOLDER_PALETTE.forEach((hex) => {
      const swatch = document.createElement("button");
      swatch.type = "button";
      swatch.className = `gsf-color-swatch${hex.toLowerCase() === selectedColor.toLowerCase() ? " gsf-selected" : ""}`;
      swatch.style.backgroundColor = hex;
      swatch.addEventListener("click", () => {
        selectedColor = hex;
        colorRow.querySelectorAll(".gsf-color-swatch").forEach((s) => s.classList.remove("gsf-selected"));
        swatch.classList.add("gsf-selected");
      });
      colorRow.appendChild(swatch);
    });
    dialog.appendChild(colorLabel);
    dialog.appendChild(colorRow);

    const selectedTabNames = new Set(
      customRecord
        ? customRecord.tabNames
        : preselectedTabName
          ? [preselectedTabName]
          : []
    );

    if (isCustom) {
      const tabsLabel = document.createElement("label");
      tabsLabel.className = "gsf-field-label";
      tabsLabel.textContent = "Selecciona las pestañas a incluir";
      const tabsBox = document.createElement("div");
      tabsBox.className = "gsf-checkbox-list";

      state.tabs.forEach((tab) => {
        const row = document.createElement("label");
        row.className = "gsf-checkbox-row";

        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = selectedTabNames.has(tab.name);
        cb.addEventListener("change", () => {
          if (cb.checked) selectedTabNames.add(tab.name);
          else selectedTabNames.delete(tab.name);
        });

        const span = document.createElement("span");
        span.textContent = tab.name;

        row.appendChild(cb);
        row.appendChild(span);
        tabsBox.appendChild(row);
      });

      dialog.appendChild(tabsLabel);
      dialog.appendChild(tabsBox);
    }

    const model = buildFolderModel();
    const parentLabel = document.createElement("label");
    parentLabel.className = "gsf-field-label";
    parentLabel.textContent = "Ubicación de la carpeta";
    const parentSelect = document.createElement("select");
    parentSelect.className = "gsf-text-input gsf-parent-select";
    parentSelect.setAttribute("aria-label", "Ubicación de la carpeta");
    const rootOption = document.createElement("option");
    rootOption.value = "";
    rootOption.textContent = "Barra principal (sin carpeta superior)";
    parentSelect.appendChild(rootOption);
    for (const candidate of model.folders) {
      if (isEditing && !isValidParent(folderToEdit.id, candidate.id, model)) continue;
      const option = document.createElement("option");
      option.value = candidate.id;
      option.textContent = folderPath(candidate, model);
      parentSelect.appendChild(option);
    }
    const originalParent = isEditing ? model.byId.get(folderToEdit.id)?.parentId || "" : "";
    parentSelect.value = originalParent;
    dialog.append(parentLabel, parentSelect);

    const footer = document.createElement("div");
    footer.className = "gsf-modal-footer";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "gsf-btn gsf-btn-secondary";
    cancelBtn.textContent = "Cancelar";
    cancelBtn.addEventListener("click", closeCustomFolderModal);

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "gsf-btn gsf-btn-primary";
    saveBtn.textContent = isEditing ? "Guardar cambios" : "Crear carpeta";
    saveBtn.addEventListener("click", () => {
      if (state.barLocked) return;
      const cleanName = nameInput.value.trim();
      if (!cleanName) {
        nameInput.focus();
        nameInput.classList.add("gsf-input-error");
        return;
      }

      const chosenParent = parentSelect.value || null;
      const latest = buildFolderModel();
      if (chosenParent && (!latest.byId.has(chosenParent) || (isEditing && !isValidParent(folderToEdit.id, chosenParent, latest)))) return;
      let editedId = folderToEdit?.id;
      if (isEditing && !isCustom) {
        const prev = state.folderOverrides[folderToEdit.id] || {};
        state.folderOverrides[folderToEdit.id] = {
          ...prev,
          name: cleanName,
          color: selectedColor
        };
      } else if (customRecord) {
        customRecord.name = cleanName;
        customRecord.color = selectedColor;
        customRecord.tabNames = Array.from(selectedTabNames);
      } else {
        editedId = `custom_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        state.customFolders.push({
          id: editedId,
          name: cleanName,
          color: selectedColor,
          tabNames: Array.from(selectedTabNames)
        });
      }

      if (isCustom) {
        // Cada hoja seleccionada pertenece a una sola carpeta personalizada.
        for (const record of state.customFolders) {
          if (record.id !== editedId) record.tabNames = record.tabNames.filter(name => !selectedTabNames.has(name));
        }
        for (const ov of Object.values(state.folderOverrides)) {
          if (Array.isArray(ov.extraTabs)) ov.extraTabs = ov.extraTabs.filter(name => !selectedTabNames.has(name));
        }
      }
      if (chosenParent !== (originalParent || null)) {
        if (chosenParent) moveFolder(editedId, chosenParent, "inside");
        else moveFolder(editedId, null, "root");
      }
      saveState();
      closeCustomFolderModal();
      renderBar();
    });

    footer.appendChild(cancelBtn);
    footer.appendChild(saveBtn);
    dialog.appendChild(footer);

    modalEl.appendChild(dialog);
    modalEl.classList.remove("gsf-modal-hidden");
    modalEl.classList.add("gsf-modal-visible");
    setTimeout(() => nameInput.focus(), 50);
  }

  function closeCustomFolderModal() {
    if (!modalEl) return;
    modalEl.classList.remove("gsf-modal-visible");
    modalEl.classList.add("gsf-modal-hidden");
  }

  /* =========================================================================
     INYECCIÓN SEGURA EN EL MENÚ CONTEXTUAL NATIVO (SIN BUCLE INFINITO)
     ========================================================================= */

  function isTabContextMenu(menuEl) {
    if (!menuEl || !menuEl.classList || !menuEl.classList.contains("goog-menu")) return false;
    const style = window.getComputedStyle(menuEl);
    if (style.display === "none" || style.visibility === "hidden") return false;

    const text = (menuEl.textContent || "").toLowerCase();
    return (
      (text.includes("duplicar") && text.includes("cambiar color")) ||
      (text.includes("duplicate") && text.includes("change color")) ||
      (text.includes("proteger hoja") && text.includes("ocultar hoja")) ||
      (text.includes("protect sheet") && text.includes("hide sheet"))
    );
  }

  function closeNativeMenu() {
    hideSubmenu();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true }));
  }

  function hideSubmenu() {
    clearTimeout(submenuHideTimer);
    if (submenuEl) {
      submenuEl.classList.remove("gsf-submenu-visible");
      submenuEl.classList.add("gsf-submenu-hidden");
    }
  }

  function scheduleHideSubmenu() {
    clearTimeout(submenuHideTimer);
    submenuHideTimer = setTimeout(hideSubmenu, 180);
  }

  function openFolderSubmenu(anchorItem, tabName) {
    if (state.barLocked) return;
    ensureUIContainers();
    clearTimeout(submenuHideTimer);
    submenuEl.innerHTML = "";

    const model = buildFolderModel();
    const { folders } = model;
    const currentFolder = folders.find((f) => f.tabs.some((t) => t.name === tabName));

    folders.forEach((folder) => {
      const isCurrent = currentFolder && currentFolder.id === folder.id;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `gsf-submenu-item${isCurrent ? " gsf-submenu-selected" : ""}`;

      const fIcon = createSvgIcon("folder", folder.color);
      fIcon.classList.add("gsf-submenu-icon");

      const label = document.createElement("span");
      label.className = "gsf-submenu-label";
      label.textContent = folderPath(folder, model);

      btn.appendChild(fIcon);
      btn.appendChild(label);

      if (isCurrent) {
        const chk = createSvgIcon("check", "#1a73e8");
        chk.classList.add("gsf-submenu-check");
        btn.appendChild(chk);
      }

      btn.addEventListener("mousedown", (e) => e.stopPropagation());
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        assignTabToFolder(tabName, folder.id);
        closeNativeMenu();
      });

      submenuEl.appendChild(btn);
    });

    if (folders.length > 0) {
      const sep = document.createElement("div");
      sep.className = "gsf-submenu-sep";
      submenuEl.appendChild(sep);
    }

    const isInCustomOrExtra =
      state.customFolders.some((cf) => cf.tabNames.includes(tabName)) ||
      Object.values(state.folderOverrides).some(
        (ov) => Array.isArray(ov.extraTabs) && ov.extraTabs.includes(tabName)
      );

    if (isInCustomOrExtra) {
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "gsf-submenu-item gsf-submenu-remove";
      removeBtn.textContent = "Quitar de carpeta";
      removeBtn.addEventListener("mousedown", (e) => e.stopPropagation());
      removeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        assignTabToFolder(tabName, null);
        closeNativeMenu();
      });
      submenuEl.appendChild(removeBtn);
    }

    const newBtn = document.createElement("button");
    newBtn.type = "button";
    newBtn.className = "gsf-submenu-item gsf-submenu-new";
    const plusIcon = createSvgIcon("plus", "#1a73e8");
    plusIcon.classList.add("gsf-submenu-icon");
    const newLabel = document.createElement("span");
    newLabel.textContent = "Nueva carpeta...";
    newBtn.appendChild(plusIcon);
    newBtn.appendChild(newLabel);
    newBtn.addEventListener("mousedown", (e) => e.stopPropagation());
    newBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      closeNativeMenu();
      openFolderEditorModal(null, tabName);
    });
    submenuEl.appendChild(newBtn);

    submenuEl.classList.remove("gsf-submenu-hidden");
    submenuEl.classList.add("gsf-submenu-visible");

    const rect = anchorItem.getBoundingClientRect();
    const subWidth = submenuEl.offsetWidth || 210;
    const subHeight = submenuEl.offsetHeight || 160;

    let left = rect.right + 2;
    if (left + subWidth > window.innerWidth - 8) {
      left = Math.max(8, rect.left - subWidth - 2);
    }

    let top = rect.top - 4;
    if (top + subHeight > window.innerHeight - 12) {
      top = Math.max(8, window.innerHeight - subHeight - 12);
    }

    submenuEl.style.left = `${left}px`;
    submenuEl.style.top = `${top}px`;
  }

  function injectContextMenuOption(menuEl) {
    if (state.barLocked || !state.lastContextTabName) return;

    // Evitar duplicar o re-renderizar si ya está inyectado para esta misma pestaña
    const existing = menuEl.querySelector(".gsf-native-menu-item");
    if (existing && existing.dataset.tabName === state.lastContextTabName) {
      return;
    }

    menuEl.querySelectorAll(".gsf-native-menu-sep, .gsf-native-menu-item").forEach((n) => n.remove());

    const sep = document.createElement("div");
    sep.className = "goog-menuseparator gsf-native-menu-sep";
    sep.setAttribute("role", "separator");

    const item = document.createElement("div");
    item.className = "goog-menuitem gsf-native-menu-item";
    item.setAttribute("role", "menuitem");
    item.dataset.tabName = state.lastContextTabName;

    const content = document.createElement("div");
    content.className = "goog-menuitem-content gsf-native-menu-content";

    const label = document.createElement("span");
    label.textContent = "Agregar a carpeta";

    const arrow = document.createElement("span");
    arrow.className = "gsf-native-menu-arrow";
    arrow.textContent = "▸";

    content.appendChild(label);
    content.appendChild(arrow);
    item.appendChild(content);

    const targetTabName = state.lastContextTabName;

    item.addEventListener("mouseenter", () => {
      item.classList.add("goog-menuitem-highlight");
      openFolderSubmenu(item, targetTabName);
    });

    item.addEventListener("mouseleave", () => {
      item.classList.remove("goog-menuitem-highlight");
      scheduleHideSubmenu();
    });

    item.addEventListener("mousedown", (e) => {
      e.stopPropagation();
    });

    item.addEventListener("click", (e) => {
      e.stopPropagation();
      openFolderSubmenu(item, targetTabName);
    });

    menuEl.appendChild(sep);
    menuEl.appendChild(item);
  }

  function checkAndInjectNativeMenus() {
    if (state.barLocked) return;
    const menus = document.querySelectorAll(".goog-menu");
    menus.forEach((menu) => {
      if (isTabContextMenu(menu)) {
        injectContextMenuOption(menu);
      }
    });
  }

  /* =========================================================================
     OBSERVADOR DE PESTAÑAS Y EVENTOS GLOBALES
     ========================================================================= */

  function syncAndRender(force = false) {
    if (dragFolderId) return;
    const scanned = scanNativeTabs();
    if (scanned.length === 0) return;

    const signature = scanned.map((t) => `${t.name}:${t.isActive ? 1 : 0}`).join("|");
    if (!force && signature === state.lastSignature) return;

    state.lastSignature = signature;
    state.tabs = scanned;
    renderBar();
  }

  function scheduleSync() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => syncAndRender(false), 180);
  }

  function startObserver() {
    if (observer) observer.disconnect();
    const targetNode =
      document.querySelector(".docs-sheet-container-bar") ||
      document.querySelector(".grid-bottom-bar") ||
      document.body;

    observer = new MutationObserver(() => {
      scheduleSync();
    });

    observer.observe(targetNode, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class"]
    });
  }

  function captureTabFromEvent(e) {
    if (state.barLocked) return;
    const tabEl = e.target.closest(".docs-sheet-tab");
    if (!tabEl) return;
    const nameEl = tabEl.querySelector(".docs-sheet-tab-name");
    const name = nameEl ? nameEl.textContent.trim() : tabEl.textContent.trim();
    if (name) {
      state.lastContextTabName = name;
      // Comprobar el menú justo después de que Google Sheets lo abra (sin MutationObserver global)
      setTimeout(checkAndInjectNativeMenus, 40);
      setTimeout(checkAndInjectNativeMenus, 150);
    }
  }

  function attachGlobalListeners() {
    document.addEventListener("contextmenu", captureTabFromEvent, true);
    document.addEventListener("drop", event => {
      if (dragFolderId && !event.target.closest(".gsf-folder-pill, .gsf-child-row")) {
        event.preventDefault();
        event.stopPropagation();
      }
    }, true);
    document.addEventListener(
      "mousedown",
      (e) => {
        if (e.target.closest(".docs-sheet-tab-dropdown")) {
          captureTabFromEvent(e);
        }
      },
      true
    );

    document.addEventListener("click", (e) => {
      if (
        popoverEl &&
        popoverEl.classList.contains("gsf-popover-visible") &&
        !popoverEl.contains(e.target) &&
        !barEl.contains(e.target)
      ) {
        closePopover(true);
      }
      if (submenuEl && !submenuEl.contains(e.target) && !e.target.closest(".gsf-native-menu-item")) {
        hideSubmenu();
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closePopover(true);
        closeCustomFolderModal();
        hideSubmenu();
      }
    });

    if (modalEl) {
      modalEl.addEventListener("click", closeCustomFolderModal);
    }

    window.addEventListener("hashchange", () => setTimeout(() => syncAndRender(true), 120));
    window.addEventListener("resize", () => {
      if (state.openFolderId && !dragFolderId) renderBar();
      hideSubmenu();
    });
  }

  /* =========================================================================
     INICIALIZACIÓN
     ========================================================================= */

  async function init() {
    state.spreadsheetId = getSpreadsheetId();
    await loadState();
    ensureUIContainers();
    attachGlobalListeners();

    const waitInterval = setInterval(() => {
      const tabs = scanNativeTabs();
      if (tabs.length > 0) {
        clearInterval(waitInterval);
        syncAndRender(true);
        startObserver();
      }
    }, 400);

    setTimeout(() => {
      clearInterval(waitInterval);
      if (!observer) startObserver();
      syncAndRender(true);
    }, 15000);
  }

  init();
})();