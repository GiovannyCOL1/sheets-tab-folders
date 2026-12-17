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
    favorites: [],
    recent: [],
    autoYears: false,
    rules: [],
    theme: "system",
    language: "es",
    tabIdentities: {},
    tabRootOverrides: [],
    undoStack: [],
    redoStack: [],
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
  let previousOrganization = null;
  let advancedView = null;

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
          restoreAdvanced(saved);
          state.undoStack = Array.isArray(saved.undoStack) ? saved.undoStack.slice(-20) : [];
          state.redoStack = Array.isArray(saved.redoStack) ? saved.redoStack.slice(-20) : [];
        }
        previousOrganization = organizationSnapshot();
        resolve();
      });
    });
  }

  function saveState(recordHistory = true) {
    const snapshot = organizationSnapshot();
    if (recordHistory && previousOrganization && JSON.stringify(snapshot) !== JSON.stringify(previousOrganization)) {
      state.undoStack = [...state.undoStack, previousOrganization].slice(-20);
      state.redoStack = [];
    }
    previousOrganization = snapshot;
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
      barLocked: state.barLocked,
      favorites: state.favorites, recent: state.recent, autoYears: state.autoYears,
      rules: state.rules, theme: state.theme, language: state.language,
      tabIdentities: state.tabIdentities, tabRootOverrides: state.tabRootOverrides, undoStack: state.undoStack, redoStack: state.redoStack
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
          stableId: nativeSheetId(node),
          element: node,
          isActive,
          dateInfo: parseDateTabName(name)
        };
      })
      .filter((t) => t.name.length > 0);
  }

  function buildFolderModel() {
    const assignedManually = new Set();
    const rootOverrides = new Set(state.tabRootOverrides);

    const customGroups = state.customFolders.map((cf) => {
      const requested = new Set(cf.tabNames);
      const matchedTabs = state.tabs.filter((t) => !assignedManually.has(t.name) && requested.has(t.name));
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
    const customById = new Map(customGroups.map(f => [f.id,f]));
    const autoFolderMap = new Map();

    const ensureAutoFolder = (folderKey, year, month, defaultLabel) => {
      if (!autoFolderMap.has(folderKey)) {
        const ov = state.folderOverrides[folderKey] || {};
        const displayName = ov.name && ov.name.trim() ? ov.name.trim() : localizedMonth(month, year, defaultLabel);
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
      if (rootOverrides.has(tab.name)) { fixedTabs.push(tab); continue; }

      const explicitAuto = autoExtraByTab.get(tab.name);
      const rule = !explicitAuto && state.rules.find(rule => rule.enabled && ruleMatches(tab.name, rule) && customById.has(rule.folderId));
      if (rule) {
        const target = customById.get(rule.folderId);
        target.tabs.push(tab);
        target.hasActiveTab ||= tab.isActive;
      } else if (tab.dateInfo && !explicitAuto) {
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
      const parent = effectiveParent(folder.id, byId);
      const seen = new Set([folder.id]);
      let cursor = parent;
      while (cursor && byId.has(cursor) && !seen.has(cursor)) {
        seen.add(cursor);
        cursor = effectiveParent(cursor, byId);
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
    else state.folderParents[sourceId] = null;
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
      else state.folderParents[child.id] = null;
    }
    // También rescatar subcarpetas temporalmente ausentes.
    for (const [id, parent] of Object.entries(state.folderParents)) {
      if (parent !== folder.id) continue;
      if (current.parentId) state.folderParents[id] = current.parentId;
      else state.folderParents[id] = null;
    }
    delete state.folderParents[folder.id];
    state.folderOrder = state.folderOrder.filter(id => id !== folder.id);
    state.customFolders = state.customFolders.filter(f => f.id !== folder.id);
    state.rules = state.rules.filter(rule => rule.folderId !== folder.id);
    expandedFolders.delete(folder.id);
    if (state.openFolderId === folder.id) state.openFolderId = null;
    saveState();
    renderBar();
  }

  function assignTabToFolder(tabName, folderId, defer = false, forceRoot = false) {
    if (state.barLocked) return;
    if (folderId && !buildFolderModel().byId.has(folderId)) return;
    state.tabRootOverrides = state.tabRootOverrides.filter(n => n !== tabName);
    if (forceRoot && !folderId) state.tabRootOverrides.push(tabName);
    state.customFolders.forEach((cf) => {
      cf.tabNames = cf.tabNames.filter((n) => n !== tabName);
    });

    Object.values(state.folderOverrides).forEach((ov) => {
      if (Array.isArray(ov.extraTabs)) {
        ov.extraTabs = ov.extraTabs.filter((n) => n !== tabName);
      }
    });

    if (!folderId) {
      if (!defer) { saveState(); renderBar(); }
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

    if (!defer) { saveState(); renderBar(); }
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
      search: "M15.5 14h-.79l-.28-.27A6.5 6.5 0 1 0 14 15.5l.27.28v.79L20 22l2-2-6.5-6zm-5 0a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9z",
      star: "M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z",
      history: "M13 3a9 9 0 0 0-9 9H1l4 4 4-4H6a7 7 0 1 1 2.1 5l-1.4 1.4A9 9 0 1 0 13 3zm-1 5v5l4 2 .8-1.4-3.3-1.6V8z",
      settings: "M19.43 12.98c.04-.32.07-.65.07-.98s-.03-.66-.08-.98l2.11-1.65-2-3.46-2.49 1a7.1 7.1 0 0 0-1.69-.98L15 3h-4l-.35 2.93c-.61.25-1.17.58-1.69.98l-2.49-1-2 3.46 2.11 1.65a6.5 6.5 0 0 0 0 1.96l-2.11 1.65 2 3.46 2.49-1c.52.4 1.08.73 1.69.98L11 21h4l.35-2.93c.61-.25 1.17-.58 1.69-.98l2.49 1 2-3.46-2.1-1.65zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z",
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
      barEl.setAttribute("aria-label", T("Carpetas de pestañas de Google Sheets"));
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
    applyTheme();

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
      expandBtn.title = T("Mostrar barra de carpetas");
      expandBtn.appendChild(createSvgIcon("folder", "#1a73e8"));
      const text = document.createElement("span");
      text.textContent = `${T("Carpetas")} (${folders.length})`;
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
      pill.title = state.barLocked ? T("Clic para abrir • Barra bloqueada") : T("Clic para abrir • Arrastra a los bordes para ordenar o al centro para anidar • Clic derecho para editar");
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

    const searchButton = toolButton("search", T("Buscar hojas"), () => openAdvanced("search"));
    const favoriteButton = toolButton("star", T("Favoritos"), () => openAdvanced("favorites"));
    const recentButton = toolButton("history", T("Recientes"), () => openAdvanced("recent"));
    const settingsButton = toolButton("settings", T("Configuración"), () => openAdvanced("settings"));
    actionsArea.append(searchButton, favoriteButton, recentButton, settingsButton);
    const eyeBtn = document.createElement("button");
    eyeBtn.type = "button";
    eyeBtn.className = `gsf-icon-btn${state.hideNativeGrouped ? " gsf-icon-btn-active" : ""}`;
    eyeBtn.title = state.hideNativeGrouped
      ? T("Mostrar todas las pestañas en la barra nativa")
      : T("Ocultar en la barra nativa las pestañas ya agrupadas");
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
    addBtn.title = state.barLocked ? T("Desbloquea la barra para crear carpetas") : T("Crear carpeta personalizada");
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
    lockBtn.title = state.barLocked ? T("Desbloquear organización de carpetas") : T("Bloquear organización de carpetas");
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
    collapseBtn.title = T("Contraer barra de carpetas");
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
    const previousFilter = popoverEl.querySelector(".gsf-folder-search");
    const oldQuery = popoverEl.dataset.folderId === folder.id ? previousFilter?.value || "" : "";
    const filterFocused = previousFilter === document.activeElement;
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
    editBtn.title = T("Editar nombre y color");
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
      delBtn.title = T("Eliminar carpeta");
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

    const filter = document.createElement("input");
    filter.type = "search";
    filter.className = "gsf-folder-search";
    filter.placeholder = T("Buscar en carpeta");
    filter.setAttribute("aria-label", filter.placeholder);
    popoverEl.appendChild(filter);
    const list = document.createElement("div");
    list.className = "gsf-popover-list";
    const drawFilter = () => {
      list.innerHTML = "";
      const query = normalizeText(filter.value);
      if (!query) appendFolderContents(list, folder);
      else {
        const model = buildFolderModel();
        const matches = collectFolderTabs(folder).filter(t => normalizeText(t.name).includes(query));
        for (const tab of matches) list.appendChild(makeSearchRow(tab, model));
        if (!matches.length) list.appendChild(makeText("div", T("Sin resultados"), "gsf-popover-empty"));
      }
    };
    filter.addEventListener("input", drawFilter);
    filter.value = oldQuery;
    drawFilter();
    popoverEl.appendChild(list);
    if (filterFocused) filter.focus();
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
      button.title = state.barLocked ? T("Abrir subcarpeta") : T("Abrir • Arrastra para ordenar o anidar • Clic derecho para editar");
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
        edit.title = T("Editar o mover subcarpeta");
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
          remove.title = T("Eliminar subcarpeta sin borrar hojas");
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
      empty.textContent = T("Sin pestañas asignadas");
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
      popoverEl.dataset.folderId = "";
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
    advancedView = null;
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
    title.textContent = isEditing ? T("Editar carpeta") : T("Nueva carpeta personalizada");
    dialog.appendChild(title);

    const nameLabel = document.createElement("label");
    nameLabel.className = "gsf-field-label";
    nameLabel.textContent = T("Nombre de la carpeta");
    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.className = "gsf-text-input";
    nameInput.placeholder = T("Ej: Reportes, Pendientes, Clientes...");
    nameInput.value = isEditing ? (folderToEdit.rawName || folderToEdit.label) : "";
    dialog.appendChild(nameLabel);
    dialog.appendChild(nameInput);

    const colorLabel = document.createElement("label");
    colorLabel.className = "gsf-field-label";
    colorLabel.textContent = T("Color de la carpeta");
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
      tabsLabel.textContent = T("Selecciona las pestañas a incluir");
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
    parentLabel.textContent = T("Ubicación de la carpeta");
    const parentSelect = document.createElement("select");
    parentSelect.className = "gsf-text-input gsf-parent-select";
    parentSelect.setAttribute("aria-label", T("Ubicación de la carpeta"));
    const rootOption = document.createElement("option");
    rootOption.value = "";
    rootOption.textContent = T("Barra principal (sin carpeta superior)");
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
    cancelBtn.textContent = T("Cancelar");
    cancelBtn.addEventListener("click", closeCustomFolderModal);

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "gsf-btn gsf-btn-primary";
    saveBtn.textContent = isEditing ? T("Guardar cambios") : T("Crear carpeta");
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
        state.tabRootOverrides = state.tabRootOverrides.filter(name => !selectedTabNames.has(name));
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
    advancedView = null;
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
      (text.includes("protect sheet") && text.includes("hide sheet")) ||
      (text.includes("duplicar") && text.includes("alterar cor")) ||
      (text.includes("proteger página") && text.includes("ocultar página"))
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
      state.tabRootOverrides.includes(tabName) ||
      state.customFolders.some((cf) => cf.tabNames.includes(tabName)) ||
      Object.values(state.folderOverrides).some(
        (ov) => Array.isArray(ov.extraTabs) && ov.extraTabs.includes(tabName)
      );

    if (isInCustomOrExtra) {
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "gsf-submenu-item gsf-submenu-remove";
      removeBtn.textContent = T("Quitar de carpeta");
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
    newLabel.textContent = T("Nueva carpeta...");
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
    label.textContent = T("Agregar a carpeta");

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

    reconcileSheetNames(scanned);
    const signature = JSON.stringify(scanned.map(t => [t.stableId, t.name, t.isActive]));
    if (!force && signature === state.lastSignature && scanned.every((t,i) => t.element === state.tabs[i]?.element)) return;

    state.lastSignature = signature;
    state.tabs = scanned;
    const annualChanged = ensureAnnualFolders();
    const active = scanned.find(t => t.isActive);
    if (active && state.recent[0] !== active.name) {
      state.recent = [active.name, ...state.recent.filter(n => n !== active.name)].slice(0, 40);
      saveState(false);
    } else if (annualChanged) saveState(false);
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

    observer = new MutationObserver(records => {
      if (records.some(record => !record.target.closest?.("#gsf-bottom-bar, #gsf-folder-popover, #gsf-modal-backdrop, #gsf-context-submenu"))) scheduleSync();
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
      if ((e.ctrlKey || e.metaKey) && e.altKey && !e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault(); e.stopPropagation(); openAdvanced("search"); return;
      }
      if (e.key === "Escape") {
        closePopover(true);
        closeCustomFolderModal();
        hideSubmenu();
      }
    });

    if (modalEl) {
      modalEl.addEventListener("click", closeCustomFolderModal);
    }

    window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change", () => applyTheme());
    window.addEventListener("hashchange", () => setTimeout(() => syncAndRender(true), 120));
    window.addEventListener("resize", () => {
      if (state.openFolderId && !dragFolderId) renderBar();
      hideSubmenu();
    });
  }


  /* PRODUCTIVIDAD, CONFIGURACIÓN Y COPIAS DE SEGURIDAD */
  const clone = value => JSON.parse(JSON.stringify(value));
  const normalizeText = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const uniqueStrings = value => Array.isArray(value) ? [...new Set(value.filter(v => typeof v === "string" && v.length <= 1000))].slice(0, 5000) : [];
  const safeId = id => typeof id === "string" && /^[a-zA-Z0-9_-]{1,150}$/.test(id) && !["__proto__", "constructor", "prototype"].includes(id);
  const objectEntries = value => value && typeof value === "object" && !Array.isArray(value) ? Object.entries(value) : [];
  function sanitizeOrganization(value) {
    const v = value && typeof value === "object" ? value : {};
    const seen = new Set();
    const customFolders = (Array.isArray(v.customFolders) ? v.customFolders : []).slice(0, 1000).filter(f => f && safeId(f.id) && !seen.has(f.id) && seen.add(f.id) && typeof f.name === "string" && f.name.trim()).map(f => ({
      id: f.id, name: f.name.slice(0, 200), color: /^#[a-f0-9]{6}$/i.test(f.color) ? f.color : FOLDER_PALETTE[0],
      tabNames: uniqueStrings(f.tabNames), ...(f.automaticYear === true ? {automaticYear: true} : {})
    }));
    const folderOverrides = Object.fromEntries(objectEntries(v.folderOverrides).filter(([id,o]) => safeId(id) && o && typeof o === "object").slice(0, 2000).map(([id,o]) => [id,{
      ...(typeof o.name === "string" ? {name:o.name.slice(0,200)} : {}),
      ...(/^#[a-f0-9]{6}$/i.test(o.color) ? {color:o.color} : {}),
      ...(Array.isArray(o.extraTabs) ? {extraTabs:uniqueStrings(o.extraTabs)} : {})
    }]));
    const folderParents = Object.fromEntries(objectEntries(v.folderParents).filter(([id,parent]) => safeId(id) && (parent === null || safeId(parent))).slice(0, 2000));
    const ids = new Set(customFolders.map(f => f.id));
    const rules = (Array.isArray(v.rules) ? v.rules : []).slice(0, 200).filter(rule => rule && typeof rule.pattern === "string" && rule.pattern.trim() && ids.has(rule.folderId) && ["contains","starts","ends","exact"].includes(rule.mode)).map(rule => ({pattern:rule.pattern.trim().slice(0,200),mode:rule.mode,folderId:rule.folderId,enabled:rule.enabled !== false}));
    return {customFolders, folderOverrides, folderOrder:uniqueStrings(v.folderOrder).filter(safeId), folderParents, autoYears:Boolean(v.autoYears), rules, tabRootOverrides:uniqueStrings(v.tabRootOverrides)};
  }
  function organizationSnapshot() {
    return clone({customFolders:state.customFolders,folderOverrides:state.folderOverrides,folderOrder:state.folderOrder,folderParents:state.folderParents,autoYears:state.autoYears,rules:state.rules,tabRootOverrides:state.tabRootOverrides});
  }
  function restoreAdvanced(saved) {
    Object.assign(state, sanitizeOrganization(saved));
    state.favorites = uniqueStrings(saved.favorites);
    state.recent = uniqueStrings(saved.recent).slice(0,40);
    state.theme = ["light","dark","system"].includes(saved.theme) ? saved.theme : "system";
    state.language = ["es","en","pt"].includes(saved.language) ? saved.language : "es";
    state.tabIdentities = Object.fromEntries(objectEntries(saved.tabIdentities).filter(([id,n]) => /^\d+$/.test(id) && typeof n === "string").slice(0,5000));
  }
  function historyStep(redo = false) {
    if (state.barLocked) return false;
    const from = redo ? state.redoStack : state.undoStack;
    const to = redo ? state.undoStack : state.redoStack;
    if (!from.length) return false;
    to.push(organizationSnapshot());
    if (to.length > 20) to.shift();
    Object.assign(state, sanitizeOrganization(from.pop()));
    state.openFolderId = null;
    saveState(false);
    return true;
  }
  function nativeSheetId(node) {
    // No confundir el ID de un nodo DOM con el gid real de Google Sheets.
    for (const key of ["data-sheet-id","data-gid"]) {
      const value = node.getAttribute(key) || node.querySelector("[" + key + "]")?.getAttribute(key);
      if (value && /^\d+$/.test(value)) return value;
    }
    const href = node.querySelector('a[href*="#gid="]')?.getAttribute("href");
    return href?.match(/[#&]gid=(\d+)(?:&|$)/)?.[1] || null;
  }
  function reconcileSheetNames(tabs) {
    let changed = false;
    const replacements = new Map();
    const names = new Set(tabs.map(t => t.name));
    for (const t of tabs) {
      if (!t.stableId) continue;
      const old = state.tabIdentities[t.stableId];
      if (old && old !== t.name && !names.has(old)) replacements.set(old,t.name);
      if (old !== t.name) { state.tabIdentities[t.stableId] = t.name; changed = true; }
    }
    if (replacements.size) {
      const rewrite = list => [...new Set(list.map(name => replacements.get(name) || name))];
      for (const f of state.customFolders) f.tabNames = rewrite(f.tabNames);
      for (const o of Object.values(state.folderOverrides)) if (Array.isArray(o.extraTabs)) o.extraTabs = rewrite(o.extraTabs);
      state.favorites = rewrite(state.favorites);
      state.recent = rewrite(state.recent);
      state.tabRootOverrides = rewrite(state.tabRootOverrides);
      // Conservar referencias a hojas renombradas también en el historial.
      for (const snapshot of [...state.undoStack,...state.redoStack]) {
        snapshot.tabRootOverrides = rewrite(snapshot.tabRootOverrides || []);
        for (const f of snapshot.customFolders || []) f.tabNames = rewrite(f.tabNames || []);
        for (const o of Object.values(snapshot.folderOverrides || {})) if (Array.isArray(o.extraTabs)) o.extraTabs = rewrite(o.extraTabs);
      }
    }
    if (changed) saveState(false);
  }
  function ensureAnnualFolders() {
    if (!state.autoYears || state.barLocked) return false;
    let changed = false;
    const model = buildFolderModel();
    for (const month of model.folders.filter(f => /^auto_\d{4}_\d{2}$/.test(f.id))) {
      if (Object.hasOwn(state.folderParents, month.id)) continue;
      const year = String(month.year);
      let parent = state.customFolders.find(f => f.name.trim() === year);
      if (!parent) {
        let id = "year_" + year;
        if (state.customFolders.some(f => f.id === id)) id += "_" + Date.now();
        parent = {id,name:year,color:getColorForAutoFolder(month.year,1),tabNames:[],automaticYear:true};
        state.customFolders.push(parent);
        changed = true;
      }
      // La jerarquía automática nunca reemplaza una decisión manual.
      if (model.byId.has(parent.id) && !isValidParent(month.id,parent.id,model)) continue;
      state.folderParents[month.id] = parent.id;
      changed = true;
    }
    return changed;
  }
  function effectiveParent(id, byId) {
    return Object.hasOwn(state.folderParents,id) ? state.folderParents[id] : null;
  }
  function ruleMatches(name, rule) {
    const text = normalizeText(name), pattern = normalizeText(rule.pattern);
    if (!pattern) return false;
    return rule.mode === "starts" ? text.startsWith(pattern) : rule.mode === "ends" ? text.endsWith(pattern) : rule.mode === "exact" ? text === pattern : text.includes(pattern);
  }
  function collectFolderTabs(folder) {
    return [...new Map([...folder.tabs,...folder.children.flatMap(collectFolderTabs)].map(t => [t.name,t])).values()];
  }
  function matchingTabs(query, model, pool = state.tabs) {
    const terms = normalizeText(query).trim().split(/\s+/).filter(Boolean);
    const paths = new Map();
    for (const f of model.folders) for (const tab of f.tabs) paths.set(tab.name, folderPath(f, model));
    return pool.filter(t => terms.every(term => normalizeText(t.name + " " + (paths.get(t.name) || "")).includes(term)));
  }
  const translations = {
    "Ej: Reportes, Pendientes, Clientes...":["E.g. Reports, Pending, Clients...","Ex.: Relatórios, Pendências, Clientes..."],"Carpetas":["Folders","Pastas"],"Buscar hojas":["Search sheets","Buscar planilhas"],"Favoritos":["Favorites","Favoritos"],"Recientes":["Recent","Recentes"],"Configuración":["Settings","Configurações"],
    "Buscar en carpeta":["Search folder","Buscar na pasta"],"Sin resultados":["No results","Sem resultados"],"Cerrar":["Close","Fechar"],
    "Buscar nombre, fecha o carpeta…":["Search name, date or folder…","Buscar nome, data ou pasta…"],"Sin hojas para mostrar":["No sheets to show","Nenhuma planilha para mostrar"],
    "Organizar":["Organize","Organizar"],"Deshacer":["Undo","Desfazer"],"Rehacer":["Redo","Refazer"],"Desbloquea la barra para modificar la organización":["Unlock the bar to edit organization","Desbloqueie a barra para alterar a organização"],
    "Carpetas anuales automáticas":["Automatic year folders","Pastas anuais automáticas"],"Apariencia":["Appearance","Aparência"],"Sistema":["System","Sistema"],"Claro":["Light","Claro"],"Oscuro":["Dark","Escuro"],
    "Idioma":["Language","Idioma"],"Reglas automáticas":["Automatic rules","Regras automáticas"],"Contiene":["Contains","Contém"],"Empieza con":["Starts with","Começa com"],"Termina con":["Ends with","Termina com"],"Coincide exactamente":["Exact match","Correspondência exata"],
    "Texto de la regla":["Rule text","Texto da regra"],"Añadir regla":["Add rule","Adicionar regra"],"Eliminar":["Delete","Excluir"],"Carpeta destino":["Destination folder","Pasta de destino"],
    "Copia de seguridad":["Backup","Cópia de segurança"],"Exportar JSON":["Export JSON","Exportar JSON"],"Importar JSON":["Import JSON","Importar JSON"],
    "Guardar en Chrome Sync":["Save to Chrome Sync","Salvar no Chrome Sync"],"Restaurar desde Chrome Sync":["Restore from Chrome Sync","Restaurar do Chrome Sync"],
    "Guardar preferencias en la nube es opcional. No se envían celdas.":["Cloud preferences are optional. Cell contents are not sent.","Salvar preferências na nuvem é opcional. O conteúdo das células não é enviado."],
    "Selecciona carpetas y hojas":["Select folders and sheets","Selecione pastas e planilhas"],"Barra principal":["Main bar","Barra principal"],"Mover selección":["Move selection","Mover seleção"],"Selecciona elementos y un destino válido.":["Select items and a valid destination.","Selecione itens e um destino válido."],
    "Seleccionar todo lo visible":["Select all visible","Selecionar tudo que está visível"],"Quitar de favoritos":["Remove favorite","Remover dos favoritos"],"Añadir a favoritos":["Add favorite","Adicionar aos favoritos"],
    "Sin carpeta":["No folder","Sem pasta"],"Crear carpeta personalizada":["Create custom folder","Criar pasta personalizada"],"Editar nombre y color":["Edit name and color","Editar nome e cor"],
    "Eliminar carpeta":["Delete folder","Excluir pasta"],"Editar carpeta":["Edit folder","Editar pasta"],"Nueva carpeta personalizada":["New custom folder","Nova pasta personalizada"],
    "Nombre de la carpeta":["Folder name","Nome da pasta"],"Color de la carpeta":["Folder color","Cor da pasta"],"Selecciona las pestañas a incluir":["Select sheets to include","Selecione as planilhas"],
    "Ubicación de la carpeta":["Folder location","Localização da pasta"],"Barra principal (sin carpeta superior)":["Main bar (no parent)","Barra principal (sem pasta superior)"],
    "Cancelar":["Cancel","Cancelar"],"Guardar cambios":["Save changes","Salvar alterações"],"Crear carpeta":["Create folder","Criar pasta"],"Sin pestañas asignadas":["No assigned sheets","Sem planilhas atribuídas"],
    "Agregar a carpeta":["Add to folder","Adicionar à pasta"],"Quitar de carpeta":["Remove from folder","Remover da pasta"],"Nueva carpeta...":["New folder...","Nova pasta..."],
    "Mostrar barra de carpetas":["Show folder bar","Mostrar barra de pastas"],"Contraer barra de carpetas":["Collapse folder bar","Recolher barra de pastas"],
    "Bloquear organización de carpetas":["Lock folder organization","Bloquear organização de pastas"],"Desbloquear organización de carpetas":["Unlock folder organization","Desbloquear organização de pastas"],
    "Mostrar todas las pestañas en la barra nativa":["Show all native tabs","Mostrar todas as abas nativas"],"Ocultar en la barra nativa las pestañas ya agrupadas":["Hide grouped native tabs","Ocultar abas agrupadas"],
    "Desbloquea la barra para crear carpetas":["Unlock to create folders","Desbloqueie para criar pastas"],"Abrir subcarpeta":["Open subfolder","Abrir subpasta"],"Editar o mover subcarpeta":["Edit or move subfolder","Editar ou mover subpasta"],"Eliminar subcarpeta sin borrar hojas":["Delete subfolder without deleting sheets","Excluir subpasta sem excluir planilhas"],
    "Clic para abrir • Barra bloqueada":["Click to open • Locked","Clique para abrir • Bloqueado"],
    "Clic para abrir • Arrastra a los bordes para ordenar o al centro para anidar • Clic derecho para editar":["Click to open • Drag to edges to reorder or center to nest • Right-click to edit","Clique para abrir • Arraste às bordas para ordenar ou ao centro para aninhar • Clique direito para editar"],
    "Abrir • Arrastra para ordenar o anidar • Clic derecho para editar":["Open • Drag to reorder or nest • Right-click to edit","Abrir • Arraste para ordenar ou aninhar • Clique direito para editar"],
    "Atajo: Ctrl/⌘ + Alt + F":["Shortcut: Ctrl/⌘ + Alt + F","Atalho: Ctrl/⌘ + Alt + F"],"Por favor, crea una carpeta personalizada primero.":["Create a custom folder first.","Crie uma pasta personalizada primeiro."],
    "Cambios guardados":["Changes saved","Alterações salvas"],"Configuración no válida":["Invalid configuration","Configuração inválida"],"¿Reemplazar la organización actual?":["Replace the current organization?","Substituir a organização atual?"],
    "Sin copia en Chrome Sync":["No Chrome Sync backup","Sem cópia no Chrome Sync"],"Error de Chrome Sync":["Chrome Sync error","Erro do Chrome Sync"],"Copia guardada":["Backup saved","Cópia salva"],"Copia demasiado grande para Chrome Sync; exporta JSON.":["Backup too large for Chrome Sync; export JSON.","Cópia grande demais para Chrome Sync; exporte JSON."],
    "Texto de la regla obligatorio":["Rule text is required","Texto da regra obrigatório"],"Carpetas de pestañas de Google Sheets":["Google Sheets tab folders","Pastas de abas do Google Sheets"]
  };
  function T(text) { return state.language === "en" ? translations[text]?.[0] || text : state.language === "pt" ? translations[text]?.[1] || text : text; }
  function localizedMonth(month,year,fallback) {
    if (state.language === "es" || !month || !year) return fallback;
    return new Intl.DateTimeFormat(state.language,{month:"long",timeZone:"UTC"}).format(new Date(Date.UTC(year,month-1,1))).toUpperCase() + " " + year;
  }
  function applyTheme() {
    const dark = state.theme === "dark" || (state.theme === "system" && window.matchMedia?.("(prefers-color-scheme: dark)").matches);
    document.body.classList.toggle("gsf-dark", Boolean(dark));
  }
  function makeText(tag, value, cls) {
    const el = document.createElement(tag); el.textContent = value; if (cls) el.className = cls; return el;
  }
  function makeButton(label, fn, cls = "gsf-btn gsf-btn-secondary") {
    const el = makeText("button",label,cls); el.type = "button"; el.addEventListener("click",fn); return el;
  }
  function toolButton(icon, label, fn) {
    const el = makeButton("",fn,"gsf-icon-btn gsf-tool-btn");
    el.title = label; el.setAttribute("aria-label",label); el.appendChild(createSvgIcon(icon,"#5f6368")); return el;
  }
  function makeSelect(options, selected, label) {
    const el = document.createElement("select"); el.className = "gsf-text-input";
    el.setAttribute("aria-label",label);
    for (const [value,text] of options) { const option = makeText("option",text); option.value = value; el.appendChild(option); }
    el.value = selected; return el;
  }
  function toggleFavorite(name) {
    if (state.barLocked) return;
    state.favorites = state.favorites.includes(name) ? state.favorites.filter(n => n !== name) : [...state.favorites,name];
    saveState(false);
  }
  function makeSearchRow(tab, model, refresh = null) {
    const row = document.createElement("div"); row.className = "gsf-result-row";
    const open = makeButton("",() => { closeCustomFolderModal(); closePopover(true); activateNativeTab(tab.name); },"gsf-result-open");
    open.appendChild(createSvgIcon("sheet",tab.isActive ? "#1a73e8" : "#0f9d58"));
    const words = document.createElement("span"); words.className = "gsf-result-text";
    words.appendChild(makeText("strong",tab.name));
    const folder = model.folders.find(f => f.tabs.some(t => t.name === tab.name));
    words.appendChild(makeText("small",folder ? folderPath(folder,model) : T("Sin carpeta")));
    open.appendChild(words); row.appendChild(open);
    const favorite = state.favorites.includes(tab.name);
    const star = toolButton("star",T(favorite ? "Quitar de favoritos" : "Añadir a favoritos"),() => {
      toggleFavorite(tab.name);
      if (refresh) refresh(); else { star.classList.toggle("gsf-favorite-on",state.favorites.includes(tab.name)); }
    });
    star.classList.toggle("gsf-favorite-on",favorite); star.disabled = state.barLocked; row.appendChild(star);
    return row;
  }
  function openAdvanced(view = "search") {
    ensureUIContainers(); closePopover(true); hideSubmenu();
    advancedView = view;
    modalEl.innerHTML = "";
    const dialog = document.createElement("div"); dialog.className = "gsf-modal-dialog gsf-advanced";
    dialog.setAttribute("role","dialog"); dialog.setAttribute("aria-modal","true"); dialog.setAttribute("aria-label",T("Configuración"));
    dialog.addEventListener("click",e => e.stopPropagation());
    const head = document.createElement("div"); head.className = "gsf-advanced-head";
    head.append(makeText("h3","Sheets Tab Folders","gsf-modal-title"),makeButton("×",closeCustomFolderModal,"gsf-advanced-close"));
    const tabs = document.createElement("div"); tabs.className = "gsf-advanced-tabs";
    const views = [["search","Buscar hojas"],["favorites","Favoritos"],["recent","Recientes"],["organize","Organizar"],["settings","Configuración"]];
    for (const [id,label] of views) tabs.appendChild(makeButton(T(label),()=>openAdvanced(id), "gsf-advanced-tab" + (view===id?" gsf-selected":"")));
    dialog.append(head,tabs);
    const body = document.createElement("div"); body.className = "gsf-advanced-body"; dialog.appendChild(body);
    modalEl.appendChild(dialog); modalEl.classList.remove("gsf-modal-hidden"); modalEl.classList.add("gsf-modal-visible");
    if (["search","favorites","recent"].includes(view)) {
      const input = document.createElement("input"); input.type="search"; input.className="gsf-text-input";
      input.placeholder=T("Buscar nombre, fecha o carpeta…"); input.setAttribute("aria-label",input.placeholder);
      const list=document.createElement("div"); list.className="gsf-advanced-list";
      const refresh = () => {
        const model=buildFolderModel(); let pool=state.tabs;
        if(view!=="search") pool=(view==="favorites"?state.favorites:state.recent).map(name=>state.tabs.find(t=>t.name===name)).filter(Boolean);
        const matches=matchingTabs(input.value,model,pool);
        list.innerHTML="";
        for(const tab of matches) list.appendChild(makeSearchRow(tab,model,refresh));
        if(!matches.length) list.appendChild(makeText("p",T("Sin hojas para mostrar"),"gsf-help"));
        input.onkeydown=e=>{if(e.key==="Enter"&&matches.length){e.preventDefault();closeCustomFolderModal();activateNativeTab(matches[0].name);}};
      };
      input.addEventListener("input",refresh); body.append(input,list,makeText("small",T("Atajo: Ctrl/⌘ + Alt + F"),"gsf-help")); refresh(); input.focus();
    } else if(view==="organize") renderOrganizer(body);
    else renderSettings(body);
  }
  function renderOrganizer(body) {
    const model=buildFolderModel();
    const history=document.createElement("div");history.className="gsf-advanced-actions";
    const undo=makeButton(T("Deshacer"),()=>{if(historyStep(false)){renderBar();openAdvanced("organize");}});
    const redo=makeButton(T("Rehacer"),()=>{if(historyStep(true)){renderBar();openAdvanced("organize");}});
    undo.disabled=state.barLocked||!state.undoStack.length;redo.disabled=state.barLocked||!state.redoStack.length;history.append(undo,redo);body.appendChild(history);
    if(state.barLocked){body.appendChild(makeText("p",T("Desbloquea la barra para modificar la organización"),"gsf-help"));return;}
    const input=document.createElement("input");input.type="search";input.className="gsf-text-input";input.placeholder=T("Buscar nombre, fecha o carpeta…");
    const list=document.createElement("div");list.className="gsf-advanced-list gsf-bulk-list";
    const chosen=new Set();let visible=[];
    const entries=[...model.folders.map(f=>({key:"f:"+f.id,label:"📁 "+folderPath(f,model)})),...state.tabs.map(t=>({key:"t:"+t.name,label:"▤ "+t.name}))];
    function draw(){list.innerHTML="";visible=entries.filter(e=>normalizeText(e.label).includes(normalizeText(input.value)));for(const e of visible){const row=document.createElement("label");row.className="gsf-checkbox-row";const cb=document.createElement("input");cb.type="checkbox";cb.checked=chosen.has(e.key);cb.onchange=()=>cb.checked?chosen.add(e.key):chosen.delete(e.key);row.append(cb,makeText("span",e.label));list.appendChild(row);}}
    input.oninput=draw;draw();
    const selectAll=makeButton(T("Seleccionar todo lo visible"),()=>{for(const e of visible)chosen.add(e.key);draw();});
    const destination=makeSelect([["",T("Barra principal")],...model.folders.map(f=>[f.id,folderPath(f,model)])],"",T("Carpeta destino"));
    const msg=makeText("p","","gsf-help");
    const move=makeButton(T("Mover selección"),()=>{
      if(state.barLocked)return;
      const ids=[...chosen].filter(k=>k.startsWith("f:")).map(k=>k.slice(2)), names=[...chosen].filter(k=>k.startsWith("t:")).map(k=>k.slice(2));
      const latest=buildFolderModel(), target=destination.value||null;
      if(!chosen.size || (target&&!latest.byId.has(target)) || ids.some(id=>!isValidParent(id,target,latest)) || (names.length&&target&&!latest.byId.has(target))) {msg.textContent=T("Selecciona elementos y un destino válido.");return;}
      const selected=new Set(ids);
      const top=ids.filter(id=>{for(let p=latest.byId.get(id)?.parentId;p;p=latest.byId.get(p)?.parentId)if(selected.has(p))return false;return true;});
      for(const id of top)moveFolder(id,target,target?"inside":"root");
      for(const name of names)assignTabToFolder(name,target,true,!target);
      saveState();renderBar();openAdvanced("organize");
    },"gsf-btn gsf-btn-primary");
    body.append(makeText("p",T("Selecciona carpetas y hojas"),"gsf-help"),input,selectAll,list,destination,move,msg);
  }
  function makeBackup() {
    return {format:"sheets-tab-folders",version:2,configuration:{...organizationSnapshot(),favorites:[...state.favorites],theme:state.theme,language:state.language}};
  }
  function validBackup(data) {
    return data && data.format==="sheets-tab-folders" && data.version===2 && data.configuration && typeof data.configuration==="object" && Array.isArray(data.configuration.customFolders);
  }
  function importBackup(data) {
    if(state.barLocked||!validBackup(data))return false;
    const value=data.configuration;
    Object.assign(state,sanitizeOrganization(value));
    state.favorites=uniqueStrings(value.favorites);
    state.theme=["light","dark","system"].includes(value.theme)?value.theme:"system";
    state.language=["es","en","pt"].includes(value.language)?value.language:"es";
    state.openFolderId=null;saveState();return true;
  }
  function renderSettings(body) {
    const row=(label,control)=>{const wrap=document.createElement("label");wrap.className="gsf-setting-row";wrap.append(makeText("span",T(label)),control);body.appendChild(wrap);};
    const auto=document.createElement("input");auto.type="checkbox";auto.checked=state.autoYears;auto.disabled=state.barLocked;
    auto.onchange=()=>{if(state.barLocked)return;state.autoYears=auto.checked;ensureAnnualFolders();saveState();renderBar();};
    row("Carpetas anuales automáticas",auto);
    const theme=makeSelect([["system",T("Sistema")],["light",T("Claro")],["dark",T("Oscuro")]],state.theme,T("Apariencia"));
    theme.onchange=()=>{state.theme=theme.value;saveState(false);applyTheme();};row("Apariencia",theme);
    const language=makeSelect([["es","Español"],["en","English"],["pt","Português"]],state.language,T("Idioma"));
    language.onchange=()=>{state.language=language.value;saveState(false);renderBar();openAdvanced("settings");};row("Idioma",language);
    body.appendChild(makeText("h4",T("Reglas automáticas")));
    const msg=makeText("p","","gsf-help");
    for(const [index,rule] of state.rules.entries()){
      const wrap=document.createElement("div");wrap.className="gsf-rule-row";
      const active=document.createElement("input");active.type="checkbox";active.checked=rule.enabled;active.disabled=state.barLocked;
      active.onchange=()=>{if(state.barLocked)return;rule.enabled=active.checked;saveState();renderBar();};
      const target=state.customFolders.find(f=>f.id===rule.folderId);
      const label=makeText("span",T(({contains:"Contiene",starts:"Empieza con",ends:"Termina con",exact:"Coincide exactamente"})[rule.mode])+": "+rule.pattern+" → "+(target?.name||"?"));
      const remove=makeButton(T("Eliminar"),()=>{if(state.barLocked)return;state.rules.splice(index,1);saveState();renderBar();openAdvanced("settings");});remove.disabled=state.barLocked;
      wrap.append(active,label,remove);body.appendChild(wrap);
    }
    if(!state.barLocked&&state.customFolders.length){
      const mode=makeSelect([["contains",T("Contiene")],["starts",T("Empieza con")],["ends",T("Termina con")],["exact",T("Coincide exactamente")]],"contains",T("Reglas automáticas"));
      const pattern=document.createElement("input");pattern.className="gsf-text-input";pattern.placeholder=T("Texto de la regla");pattern.maxLength=200;
      const target=makeSelect(state.customFolders.map(f=>[f.id,f.name]),state.customFolders[0].id,T("Carpeta destino"));
      const add=makeButton(T("Añadir regla"),()=>{if(state.barLocked)return;if(!pattern.value.trim()){msg.textContent=T("Texto de la regla obligatorio");return;}state.rules.push({mode:mode.value,pattern:pattern.value.trim(),folderId:target.value,enabled:true});saveState();renderBar();openAdvanced("settings");},"gsf-btn gsf-btn-primary");
      body.append(mode,pattern,target,add);
    }else if(!state.customFolders.length)body.appendChild(makeText("p",T("Por favor, crea una carpeta personalizada primero."),"gsf-help"));
    body.appendChild(makeText("h4",T("Copia de seguridad")));
    const actions=document.createElement("div");actions.className="gsf-advanced-actions";
    actions.appendChild(makeButton(T("Exportar JSON"),()=>{const blob=new Blob([JSON.stringify(makeBackup(),null,2)],{type:"application/json"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="sheets-tab-folders-backup.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}));
    const file=document.createElement("input");file.type="file";file.accept=".json,application/json";file.hidden=true;
    const imported=makeButton(T("Importar JSON"),()=>file.click());imported.disabled=state.barLocked;actions.append(imported,file);
    file.onchange=async()=>{try{if(state.barLocked||!file.files[0]||file.files[0].size>2*1024*1024)throw Error();const data=JSON.parse(await file.files[0].text());if(!validBackup(data))throw Error();if(window.confirm(T("¿Reemplazar la organización actual?"))&&importBackup(data)){renderBar();openAdvanced("settings");}}catch{msg.textContent=T("Configuración no válida");}file.value="";};
    body.append(actions,makeText("p",T("Guardar preferencias en la nube es opcional. No se envían celdas."),"gsf-help"));
    const cloud=document.createElement("div");cloud.className="gsf-advanced-actions";
    const syncKey="gsf_sync_"+state.spreadsheetId;
    const push=makeButton(T("Guardar en Chrome Sync"),async()=>{try{const backup=makeBackup();if(new Blob([JSON.stringify({[syncKey]:backup})]).size>7500){msg.textContent=T("Copia demasiado grande para Chrome Sync; exporta JSON.");return;}await chrome.storage.sync.set({[syncKey]:backup});msg.textContent=T("Copia guardada");}catch{msg.textContent=T("Error de Chrome Sync");}});
    const pull=makeButton(T("Restaurar desde Chrome Sync"),async()=>{try{if(state.barLocked)return;const result=await chrome.storage.sync.get(syncKey);if(!validBackup(result[syncKey])){msg.textContent=T("Sin copia en Chrome Sync");return;}if(window.confirm(T("¿Reemplazar la organización actual?"))&&importBackup(result[syncKey])){renderBar();openAdvanced("settings");}}catch{msg.textContent=T("Error de Chrome Sync");}});
    push.disabled=!chrome?.storage?.sync;pull.disabled=state.barLocked||!chrome?.storage?.sync;cloud.append(push,pull);body.append(cloud,msg);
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