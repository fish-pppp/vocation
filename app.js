(function () {
  const CATEGORY_EMOJI = {
    myhotel: "⭐",
    concert: "🎤",
    casino: "🎰",
    food: "🍜",
    sight: "📸",
    hotel: "🏨",
    shop: "🛍️",
    transit: "🚌"
  };

  const STORAGE_KEY = "xhs_macau_itinerary_v1";

  function clonePreset(key) {
    const preset = ITINERARY_PRESETS[key] || ITINERARY_PRESETS.balanced;
    return JSON.parse(JSON.stringify(preset.days));
  }

  function loadItinerary() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed[1] && parsed[2] && parsed[3]) return parsed;
      }
    } catch (e) {}
    return clonePreset("balanced");
  }

  function saveItinerary() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.itinerary));
    } catch (e) {}
  }

  const state = {
    tab: "nodes",
    area: "all",
    category: "all",
    search: "",
    selectedPoiId: null,
    pinnedPoiId: null,
    selectedNoteId: null,
    highlightedPoiIds: [],
    overlayPoiIds: [],
    activeRoute: null,
    activeDay: 1,
    activePreset: "balanced",
    pickedPreset: "balanced",
    placeQuery: "",
    placeTime: "待定",
    adderOpen: false,
    skipAdderFocus: false,
    confirmPreset: false,
    itinerary: null
  };
  state.itinerary = loadItinerary();

  const poiById = Object.fromEntries(MACAU_POIS.map((p) => [p.id, p]));
  const noteById = Object.fromEntries(XHS_NOTES.map((n) => [n.id, n]));
  const poiHaystack = Object.fromEntries(MACAU_POIS.map((p) => {
    const notes = p.noteIds.map((id) => {
      const note = noteById[id];
      return note ? `${note.title} ${note.author}` : "";
    }).join(" ");
    return [p.id, `${p.name} ${p.address} ${p.desc} ${p.areaLabel} ${p.categoryLabel} ${notes}`.toLowerCase()];
  }));
  const noteHaystack = Object.fromEntries(XHS_NOTES.map((n) => {
    const names = n.poiIds.map((id) => poiById[id]?.name || "").join(" ");
    return [n.id, `${n.title} ${n.author} ${n.desc} ${names}`.toLowerCase()];
  }));

  const HOME = { center: [22.172, 113.553], zoom: 13 };

  if (typeof L === "undefined") {
    const list = document.getElementById("sidebar-list");
    if (list) {
      list.innerHTML = `<div class="empty-state">地图没有加载出来。请检查网络后刷新页面。</div>`;
    }
    return;
  }

  // Initialize Leaflet map centered on Macau
  const map = L.map("map", {
    center: HOME.center,
    zoom: HOME.zoom,
    zoomControl: true,
    bounceAtZoomLimits: false,
    wheelPxPerZoomLevel: 90
  });

  const amapLayer = L.tileLayer(
    "https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}",
    {
      subdomains: ["1", "2", "3", "4"],
      attribution: "&copy; 高德地图",
      maxZoom: 18
    }
  ).addTo(map);

  const osmLayer = L.tileLayer(
    "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19
    }
  );

  L.control
    .layers(
      { "中文街道地图 (高德)": amapLayer, "OpenStreetMap": osmLayer },
      null,
      { position: "topright" }
    )
    .addTo(map);

  const clusterLayer = (typeof L.markerClusterGroup === "function"
    ? L.markerClusterGroup({
        showCoverageOnHover: false,
        maxClusterRadius: 48,
        spiderfyOnMaxZoom: true,
        spiderfyDistanceMultiplier: 1.7,
        zoomToBoundsOnClick: true,
        animate: true,
        animateAddingMarkers: false,
        disableClusteringAtZoom: 18,
        chunkedLoading: false,
        iconCreateFunction: clusterIcon
      })
    : L.layerGroup()
  ).addTo(map);
  const featuredLayer = L.layerGroup().addTo(map);
  const routeLayer = L.layerGroup().addTo(map);
  const markerByPoiId = {};
  let markerSig = "";
  let listSig = "";
  let searchTimer = 0;
  let composing = false;
  let toastTimer = 0;

  // DOM refs
  const sidebar = document.getElementById("sidebar");
  const sidebarList = document.getElementById("sidebar-list");
  const resultCountEl = document.getElementById("result-count");
  const searchInput = document.getElementById("search-input");
  const clearSearchBtn = document.getElementById("clear-search");
  const nodeFiltersEl = document.getElementById("node-filters");
  const mobileToggleBtn = document.getElementById("mobile-toggle-btn");
  const sheetHandle = document.getElementById("sheet-handle");
  const sheetHandleText = document.getElementById("sheet-handle-text");

  function motionDuration(seconds) {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : seconds;
  }

  function isMobile() {
    return window.innerWidth <= 820;
  }

  function collapseMobile() {
    if (!isMobile()) return;
    sidebar.classList.add("collapsed");
    syncMobileSheetLabel();
  }

  let toastAction = null;

  function showToast(text, action) {
    const toast = document.getElementById("map-toast");
    if (!toast) return;
    toastAction = action || null;
    toast.textContent = text;
    toast.classList.toggle("actionable", Boolean(action));
    toast.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.add("hidden");
      toastAction = null;
    }, action ? 4200 : 2400);
  }

  function daysForPoi(poiId) {
    return [1, 2, 3].filter((day) => (state.itinerary[day] || []).some((item) => item.poiId === poiId));
  }

  function amapUrlFor(poi) {
    return `https://uri.amap.com/marker?position=${poi.lng},${poi.lat}&name=${encodeURIComponent(poi.name)}`;
  }

  function syncPlanDayBar() {
    const bar = document.getElementById("plan-day-bar");
    if (!bar) return;
    bar.classList.toggle("hidden", state.tab !== "nodes");
    bar.querySelectorAll("[data-plan-day]").forEach((btn) => {
      const on = Number(btn.dataset.planDay) === state.activeDay;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    });
  }

  function syncCounts() {
    if (!resultCountEl) return;
    if (state.tab === "notes") {
      const n = getFilteredNotes().length;
      resultCountEl.textContent = `显示 ${n}/${XHS_NOTES.length} 篇笔记`;
    } else if (state.tab === "itinerary") {
      const day = state.itinerary[state.activeDay] || [];
      const q = state.search.trim();
      resultCountEl.textContent = q
        ? `Day ${state.activeDay} · 搜索「${q}」`
        : `Day ${state.activeDay} · ${day.length} 个安排 · ${MACAU_POIS.length} 个地点`;
    } else {
      const n = getFilteredPois().length;
      resultCountEl.textContent = `显示 ${n}/${MACAU_POIS.length} 个节点 · ${XHS_NOTES.length} 篇笔记`;
    }
    const noteTabCount = document.getElementById("note-tab-count");
    if (noteTabCount) noteTabCount.textContent = String(XHS_NOTES.length);
  }

  function syncMobileSheetLabel() {
    if (!sheetHandleText) return;
    const isCollapsed = sidebar.classList.contains("collapsed");
    if (!isCollapsed) {
      sheetHandleText.textContent = "🗺️ 收起列表 · 查看地图";
      return;
    }
    if (state.tab === "notes") {
      sheetHandleText.textContent = `📍 展开笔记（${getFilteredNotes().length}/${XHS_NOTES.length}）`;
    } else if (state.tab === "itinerary") {
      const n = (state.itinerary[state.activeDay] || []).length;
      sheetHandleText.textContent = `📍 展开行程 · Day ${state.activeDay}（${n} 站）`;
    } else {
      sheetHandleText.textContent = `📍 展开节点（${getFilteredPois().length}/${MACAU_POIS.length}）`;
    }
  }

  function mapFitOptions(maxZoom) {
    const mobile = isMobile();
    return {
      paddingTopLeft: [mobile ? 20 : 40, mobile ? 68 : 48],
      paddingBottomRight: [mobile ? 20 : 40, mobile ? 128 : 36],
      duration: motionDuration(0.45),
      maxZoom: maxZoom || 16
    };
  }

  function shiftForSheet(lat, lng, zoom) {
    if (!isMobile()) return [lat, lng];
    const point = map.project([lat, lng], zoom);
    const shifted = map.unproject(point.add([0, 74]), zoom);
    return [shifted.lat, shifted.lng];
  }

  if (isMobile()) {
    sidebar.classList.add("collapsed");
  }

  function clusterIcon(cluster) {
    const count = cluster.getChildCount();
    const hot = cluster.getAllChildMarkers().some((marker) => {
      return marker.poiId === state.selectedPoiId || state.highlightedPoiIds.includes(marker.poiId);
    });
    const size = count >= 20 ? 46 : count >= 8 ? 40 : 34;
    return L.divIcon({
      html: `<div class="cluster-bubble${hot ? " hot" : ""}" style="width:${size}px;height:${size}px">${count}</div>`,
      className: "cluster-icon",
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2]
    });
  }

  function createPinIcon(poi) {
    const emoji = CATEGORY_EMOJI[poi.category] || "📍";
    const size = poi.featured ? 38 : 30;
    const cls = poi.featured ? `custom-pin ${poi.category} featured` : `custom-pin ${poi.category}`;
    return L.divIcon({
      className: "pin-icon",
      html: `<div class="${cls}"><span>${emoji}</span></div>`,
      iconSize: [size, size],
      iconAnchor: [size / 2, size],
      popupAnchor: [0, -size + 2]
    });
  }

  function escapeHtml(str) {
    return String(str)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function getPoiImage(poi) {
    if (poi.image) return poi.image;
    for (const nid of poi.noteIds || []) {
      const note = noteById[nid];
      if (note && note.cover) return note.cover;
    }
    return "";
  }

  function openLightbox(src) {
    if (!src) return;
    const overlay = document.createElement("div");
    overlay.className = "img-lightbox";
    overlay.innerHTML = `<img src="${escapeHtml(src)}" alt="" referrerpolicy="no-referrer" />`;
    overlay.addEventListener("click", () => overlay.remove());
    document.body.appendChild(overlay);
  }

  window.__openXhsLightbox = openLightbox;

  function buildPopupHtml(poi) {
    const amapUrl = amapUrlFor(poi);
    const gmapUrl = `https://www.google.com/maps/search/?api=1&query=${poi.lat},${poi.lng}`;
    const planned = daysForPoi(poi.id);
    const imgUrl = getPoiImage(poi);
    const coverHtml = imgUrl
      ? `<img class="popup-cover" src="${escapeHtml(imgUrl)}" alt="${escapeHtml(poi.name)}" referrerpolicy="no-referrer" onclick="window.__openXhsLightbox('${escapeHtml(imgUrl)}')" onerror="this.style.display='none'" />`
      : "";
    const noteLinks = poi.noteIds
      .map((nid, idx) => {
        const note = noteById[nid];
        if (!note) return "";
        return `<a class="popup-btn xhs" href="${escapeHtml(note.url)}" target="_blank" rel="noopener">📕 来源笔记${poi.noteIds.length > 1 ? idx + 1 : ""}</a>`;
      })
      .join("");

    return `
      <div class="popup-box">
        ${coverHtml}
        <h3>${CATEGORY_EMOJI[poi.category] || "📍"} ${escapeHtml(poi.name)}</h3>
        <div class="popup-addr">${escapeHtml(poi.areaLabel)} · ${escapeHtml(poi.address)}</div>
        <div class="popup-desc">${escapeHtml(poi.desc)}</div>
        ${planned.length ? `<div class="popup-plan">已排进 Day ${planned.join("、")}</div>` : ""}
        <div class="popup-actions">
          <a class="popup-btn amap" href="${amapUrl}" target="_blank" rel="noopener">高德导航</a>
          <a class="popup-btn gmap" href="${gmapUrl}" target="_blank" rel="noopener">Google Maps</a>
          ${noteLinks}
        </div>
      </div>
    `;
  }

  function matchesAreaCategory(poi) {
    if (state.area !== "all" && poi.area !== state.area) return false;
    if (state.category !== "all" && poi.category !== state.category) return false;
    return true;
  }

  function getFilteredPois() {
    const q = state.search.trim().toLowerCase();
    return MACAU_POIS.filter((poi) => {
      if (!matchesAreaCategory(poi)) return false;
      if (!q) return true;
      return poiHaystack[poi.id].includes(q);
    });
  }

  function getFilteredNotes() {
    const q = state.search.trim().toLowerCase();
    if (!q) return XHS_NOTES;
    return XHS_NOTES.filter((note) => noteHaystack[note.id].includes(q));
  }

  function getVisiblePois() {
    const seen = new Set();
    const list = [];
    const add = (poi) => {
      if (!poi || seen.has(poi.id)) return;
      seen.add(poi.id);
      list.push(poi);
    };

    if (state.tab === "notes") {
      getFilteredNotes().forEach((note) => {
        note.poiIds.forEach((id) => add(poiById[id]));
      });
    } else {
      getFilteredPois().forEach(add);
    }

    state.overlayPoiIds.forEach((id) => add(poiById[id]));
    if (state.pinnedPoiId) add(poiById[state.pinnedPoiId]);
    state.highlightedPoiIds.forEach((id) => add(poiById[id]));
    return list;
  }

  function scrollSelectedIntoView() {
    const card = sidebarList.querySelector(`.node-card[data-poi-id="${state.selectedPoiId}"]`);
    if (!card) return;
    card.scrollIntoView({ behavior: motionDuration(0.3) ? "smooth" : "auto", block: "nearest" });
  }

  function syncPinSelection(refreshClusters) {
    const highlighted = new Set(state.highlightedPoiIds);
    Object.entries(markerByPoiId).forEach(([id, marker]) => {
      const el = marker.getElement();
      if (!el) return;
      el.classList.toggle("is-selected", id === state.selectedPoiId);
      el.classList.toggle("is-highlighted", highlighted.has(id) && id !== state.selectedPoiId);
      const poi = poiById[id];
      marker.setZIndexOffset((poi && poi.featured ? 800 : 0) + (id === state.selectedPoiId ? 600 : highlighted.has(id) ? 280 : 0));
    });
    if (refreshClusters !== false && typeof clusterLayer.refreshClusters === "function") {
      clusterLayer.refreshClusters();
    }
  }

  function revealPoi(poiId) {
    const poi = poiById[poiId];
    const marker = markerByPoiId[poiId];
    if (!poi || !marker) return;
    let parent = null;
    if (!poi.featured && typeof clusterLayer.getVisibleParent === "function") {
      parent = clusterLayer.getVisibleParent(marker);
    }
    if (parent && parent !== marker && typeof clusterLayer.zoomToShowLayer === "function") {
      clusterLayer.zoomToShowLayer(marker, () => {
        marker.openPopup();
        syncPinSelection();
      });
      return;
    }
    const zoom = Math.max(map.getZoom(), 16);
    map.flyTo(shiftForSheet(poi.lat, poi.lng, zoom), zoom, { duration: motionDuration(0.45) });
    marker.openPopup();
  }

  function focusPoi(poiId) {
    const poi = poiById[poiId];
    if (!poi) return;
    const outsideFilter = state.tab === "nodes" && !getFilteredPois().some((item) => item.id === poiId);
    state.selectedPoiId = poiId;
    state.pinnedPoiId = poiId;
    state.highlightedPoiIds = [poiId];
    state.selectedNoteId = null;
    collapseMobile();
    renderMarkers();
    if (state.tab !== "itinerary") {
      renderSidebar({ selectionOnly: true, scrollToSelected: state.tab === "nodes" });
    }
    revealPoi(poiId);
    if (outsideFilter) showToast("这个地点不在当前筛选里，已单独标在地图上");
  }

  function focusNote(noteId) {
    const note = noteById[noteId];
    if (!note) return;
    const pois = note.poiIds.map((id) => poiById[id]).filter(Boolean);
    if (!pois.length) return;
    state.selectedNoteId = noteId;
    state.selectedPoiId = pois[0].id;
    state.pinnedPoiId = null;
    state.highlightedPoiIds = pois.map((poi) => poi.id);
    collapseMobile();
    renderMarkers();
    renderSidebar({ selectionOnly: true });
    if (pois.length === 1) {
      revealPoi(pois[0].id);
      return;
    }
    map.flyToBounds(L.latLngBounds(pois.map((poi) => [poi.lat, poi.lng])), mapFitOptions(15));
    showToast(`这篇笔记关联 ${pois.length} 个地点，已在地图上标出`);
  }

  function addMarker(poi) {
    const marker = L.marker([poi.lat, poi.lng], {
      icon: createPinIcon(poi),
      title: poi.name,
      zIndexOffset: poi.featured ? 1000 : 0
    });
    marker.poiId = poi.id;
    if (poi.badgeLabel) {
      marker.bindTooltip(poi.badgeLabel, {
        permanent: true,
        direction: "top",
        className: "pin-label",
        offset: [0, poi.featured ? -40 : -32]
      });
    }
    marker.bindPopup(buildPopupHtml(poi), {
      maxWidth: isMobile() ? 250 : 300,
      autoPanPaddingTopLeft: [20, 70],
      autoPanPaddingBottomRight: [20, isMobile() ? 96 : 24]
    });
    marker.on("click", () => {
      state.selectedPoiId = poi.id;
      state.pinnedPoiId = poi.id;
      state.highlightedPoiIds = [poi.id];
      state.selectedNoteId = null;
      syncPinSelection();
      if (state.tab !== "itinerary") {
        renderSidebar({ selectionOnly: true, scrollToSelected: state.tab === "nodes" });
      }
    });
    marker.addTo(poi.featured ? featuredLayer : clusterLayer);
    markerByPoiId[poi.id] = marker;
  }

  function renderMarkers() {
    const pois = getVisiblePois();
    const sig = `${state.tab}|${state.activeRoute || ""}|${pois.map((poi) => poi.id).join(",")}`;
    if (sig === markerSig) {
      syncPinSelection();
      return;
    }
    markerSig = sig;
    featuredLayer.clearLayers();
    clusterLayer.clearLayers();
    Object.keys(markerByPoiId).forEach((key) => delete markerByPoiId[key]);
    pois.forEach(addMarker);
    syncPinSelection();
  }

  function currentListSig() {
    if (state.tab === "notes") {
      return `notes|${state.search}|${getFilteredNotes().map((note) => note.id).join(",")}`;
    }
    if (state.tab === "itinerary") {
      return `itin|${state.activeDay}|${state.activePreset}|${state.search}|${JSON.stringify(state.itinerary)}`;
    }
    return `nodes|${state.area}|${state.category}|${state.search}|${state.activeDay}|${getFilteredPois().map((poi) => poi.id).join(",")}`;
  }

  function renderSidebar(opts = {}) {
    const sig = currentListSig();
    if (opts.selectionOnly && sig === listSig && state.tab !== "itinerary") {
      sidebarList.querySelectorAll(".node-card").forEach((card) => {
        card.classList.toggle("selected", card.dataset.poiId === state.selectedPoiId);
      });
      sidebarList.querySelectorAll(".note-card").forEach((card) => {
        card.classList.toggle("selected", card.dataset.noteId === state.selectedNoteId);
      });
      if (opts.scrollToSelected) scrollSelectedIntoView();
      return;
    }
    const keepScroll = opts.preserveScroll ? sidebarList.scrollTop : 0;
    listSig = sig;
    if (state.tab === "nodes") {
      nodeFiltersEl.classList.remove("hidden");
      const pois = getFilteredPois();
      if (pois.length === 0) {
        sidebarList.innerHTML = `<div class="empty-state">没有找到匹配的地图节点，试试清空搜索或切换筛选条件。</div>`;
        syncCounts();
        syncMobileSheetLabel();
        syncPlanDayBar();
        return;
      }

      sidebarList.innerHTML = pois
        .map((poi) => {
          const isSelected = state.selectedPoiId === poi.id ? "selected" : "";
          const noteLinks = poi.noteIds
            .map((nid, idx) => {
              const note = noteById[nid];
              if (!note) return "";
              return `<a class="source-link" href="${escapeHtml(note.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">📕 ${escapeHtml(note.title.slice(0, 14))}${note.title.length > 14 ? "…" : ""}</a>`;
            })
            .join("");

          const planned = daysForPoi(poi.id);
          const onThisDay = planned.includes(state.activeDay);
          const elsewhere = planned.filter((day) => day !== state.activeDay);
          const addControl = onThisDay
            ? `<button type="button" class="add-to-day-btn added" data-open-plan="${poi.id}">已在 Day ${state.activeDay}</button>`
            : `<button type="button" class="add-to-day-btn" data-add-poi="${poi.id}">+ 加入 Day ${state.activeDay}</button>`;
          const elsewhereNote = elsewhere.length ? `<span class="on-plan-note">也在 Day ${elsewhere.join("、")}</span>` : "";
          const imgUrl = getPoiImage(poi);
          const thumbHtml = imgUrl
            ? `<img class="node-thumb" src="${escapeHtml(imgUrl)}" alt="${escapeHtml(poi.name)}" loading="lazy" referrerpolicy="no-referrer" onclick="event.stopPropagation(); window.__openXhsLightbox('${escapeHtml(imgUrl)}')" onerror="this.style.display='none'" />`
            : "";
          return `
            <article class="node-card ${isSelected}" data-poi-id="${poi.id}">
              <div class="node-card-inner">
                <div class="node-card-main">
                  <div class="card-top">
                    <h3 class="node-title">${CATEGORY_EMOJI[poi.category] || "📍"} ${escapeHtml(poi.name)}</h3>
                    <span class="cat-pill ${poi.category}">${escapeHtml(poi.categoryLabel)}</span>
                  </div>
                  <div class="node-meta">${escapeHtml(poi.areaLabel)} · ${escapeHtml(poi.address)}</div>
                  <p class="node-desc">${escapeHtml(poi.desc)}</p>
                </div>
                ${thumbHtml}
              </div>
              <div class="node-sources">
                ${addControl}
                ${elsewhereNote}
                <a class="source-link nav-link" href="${amapUrlFor(poi)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">高德导航</a>
                ${noteLinks}
              </div>
            </article>
          `;
        })
        .join("");

    } else if (state.tab === "itinerary") {
      nodeFiltersEl.classList.add("hidden");
      renderItineraryTab();
    } else {
      nodeFiltersEl.classList.add("hidden");
      const notes = getFilteredNotes();
      if (notes.length === 0) {
        sidebarList.innerHTML = `<div class="empty-state">没有找到匹配的收藏笔记。</div>`;
        syncCounts();
        syncMobileSheetLabel();
        syncPlanDayBar();
        return;
      }

      sidebarList.innerHTML = notes
        .map((note, index) => {
          const poiChips = note.poiIds
            .map((pid) => {
              const p = poiById[pid];
              if (!p) return "";
              return `<button class="poi-jump-chip" data-jump-poi="${pid}">📍 ${escapeHtml(p.name)}</button>`;
            })
            .join("");
          const isSelected = state.selectedNoteId === note.id ? "selected" : "";

          return `
            <article class="note-card ${isSelected}" data-note-id="${note.id}">
              <div class="note-card-inner">
                <img class="note-thumb" src="${escapeHtml(note.cover)}" alt="" width="72" height="92" decoding="async" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none'" />
                <div class="note-body">
                  <h3 class="note-title">${index + 1}. ${escapeHtml(note.title)}</h3>
                  <div class="note-author">@${escapeHtml(note.author)} · ❤️ ${escapeHtml(note.likes)} · ${escapeHtml(note.date)}</div>
                  <p class="node-desc">${escapeHtml(note.desc)}</p>
                  <div class="note-poi-chips">
                    ${poiChips}
                    <a class="source-link" href="${escapeHtml(note.url)}" target="_blank" rel="noopener">打开小红书原笔记 ↗</a>
                  </div>
                </div>
              </div>
            </article>
          `;
        })
        .join("");
    }
    if (keepScroll) sidebarList.scrollTop = keepScroll;
    if (opts.scrollToSelected) scrollSelectedIntoView();
    syncCounts();
    syncMobileSheetLabel();
    syncPlanDayBar();
  }

  const PLACE_TIMES = ["09:00", "12:30", "15:00", "18:30", "22:00", "待定"];
  let undoPlan = null;
  let highlightStopIdx = null;

  function addStop(poiId, time) {
    const day = state.itinerary[state.activeDay];
    if (!poiById[poiId] || day.some((item) => item.poiId === poiId)) return false;
    undoPlan = null;
    day.push({
      poiId,
      time: time || state.placeTime || "待定",
      note: ""
    });
    highlightStopIdx = day.length - 1;
    saveItinerary();
    return true;
  }

  function suggestPlaces(query) {
    const onDay = new Set((state.itinerary[state.activeDay] || []).map((item) => item.poiId));
    const q = query.trim().toLowerCase();
    return MACAU_POIS
      .filter((poi) => !q || poiHaystack[poi.id].includes(q))
      .sort((a, b) => {
        const aOn = onDay.has(a.id) ? 1 : 0;
        const bOn = onDay.has(b.id) ? 1 : 0;
        if (aOn !== bOn) return aOn - bOn;
        const aFeat = a.featured ? 0 : 1;
        const bFeat = b.featured ? 0 : 1;
        return aFeat - bFeat;
      })
      .slice(0, q ? 8 : 5);
  }

  function drawDayRoute(dayNum) {
    routeLayer.clearLayers();
    state.activeRoute = null;
    document.querySelectorAll(".route-btn[data-route]").forEach((b) => {
      b.classList.remove("active");
      b.setAttribute("aria-pressed", "false");
    });

    const items = state.itinerary[dayNum] || [];
    state.overlayPoiIds = items.map((item) => item.poiId);
    renderMarkers();

    const latlngs = items
      .map((item) => poiById[item.poiId])
      .filter(Boolean)
      .map((p) => [p.lat, p.lng]);

    if (latlngs.length === 0) {
      showToast("这一天还没有可以画线的地点");
      return;
    }

    if (latlngs.length > 1) {
      const line = L.polyline(latlngs, {
        color: "#e11d48",
        weight: 4,
        opacity: 0.88,
        dashArray: "8, 6"
      }).addTo(routeLayer);
      map.flyToBounds(line.getBounds(), mapFitOptions(15));
    } else {
      map.flyTo(shiftForSheet(latlngs[0][0], latlngs[0][1], 15), 15, { duration: motionDuration(0.45) });
    }

    items.forEach((item, idx) => {
      const p = poiById[item.poiId];
      if (!p) return;
      L.circleMarker([p.lat, p.lng], {
        radius: 9,
        fillColor: "#e11d48",
        color: "#fff",
        weight: 2,
        fillOpacity: 1
      })
        .bindTooltip(`Day${dayNum} · ${idx + 1}. ${p.name} (${item.time})`, { direction: "top" })
        .addTo(routeLayer);
    });

    if (window.innerWidth <= 820) {
      sidebar.classList.add("collapsed");
      syncMobileSheetLabel();
    }
  }

  function syncSearchPlaceholder() {
    if (!searchInput) return;
    searchInput.placeholder = state.tab === "itinerary"
      ? "筛选今天已经排好的地点..."
      : "搜索地点、店名、街道或笔记关键词...";
  }

  function renderItineraryTab() {
    const dayItems = state.itinerary[state.activeDay] || [];
    const presetOptions = Object.entries(ITINERARY_PRESETS)
      .map(([k, v]) => `<option value="${k}" ${state.pickedPreset === k ? "selected" : ""}>${escapeHtml(v.label)}</option>`)
      .join("");
    const dayCount = (day) => (state.itinerary[day] || []).length;
    const onDay = new Set(dayItems.map((item) => item.poiId));
    const suggestions = suggestPlaces(state.placeQuery);
    const timeChips = PLACE_TIMES.map((time) => {
      const on = state.placeTime === time ? "active" : "";
      return `<button type="button" class="time-chip ${on}" data-place-time="${time}">${time}</button>`;
    }).join("");
    const showSuggestions = state.adderOpen || state.placeQuery.trim();
    const suggestionHtml = !showSuggestions
      ? ""
      : suggestions.length
        ? suggestions.map((poi) => {
            const added = onDay.has(poi.id);
            return `<button type="button" class="place-pick ${added ? "on-day" : ""}" data-pick-poi="${poi.id}">
              <span class="place-pick-name">${CATEGORY_EMOJI[poi.category] || "📍"} ${escapeHtml(poi.name)}</span>
              <span class="place-pick-meta">${escapeHtml(poi.areaLabel)}${added ? " · 已在今天" : " · 点此加入"}</span>
            </button>`;
          }).join("")
        : `<div class="place-empty">收藏里没有匹配的地点。换个店名或街道试试。</div>`;
    const presetActions = state.confirmPreset
      ? `<div class="preset-confirm">套用后会覆盖三天现有安排。
          <button type="button" class="itin-btn primary" id="confirm-preset-btn">确认覆盖</button>
          <button type="button" class="itin-btn" id="cancel-preset-btn">取消</button>
        </div>`
      : `<button type="button" class="itin-btn" id="apply-preset-btn">套用到三天</button>`;

    const query = state.search.trim().toLowerCase();
    const visibleStops = [];
    dayItems.forEach((item, idx) => {
      const poi = poiById[item.poiId];
      if (!poi) return;
      if (query) {
        const hay = `${poi.name} ${poi.address} ${item.note} ${item.time}`.toLowerCase();
        if (!hay.includes(query)) return;
      }
      visibleStops.push({ item, idx, poi });
    });

    const cardsHtml = visibleStops.length
      ? visibleStops
          .map(({ item, idx, poi }) => {
            const justAdded = idx === highlightStopIdx ? "just-added" : "";
            return `
              <div class="itin-card ${justAdded}" data-itin-idx="${idx}">
                <div class="itin-card-head">
                  <span class="itin-step-badge">${idx + 1}</span>
                  <input class="itin-time-input" type="text" value="${escapeHtml(item.time)}" data-edit-time="${idx}" title="修改时间" />
                  <button class="itin-place-btn" data-itin-focus="${poi.id}">${CATEGORY_EMOJI[poi.category] || "📍"} ${escapeHtml(poi.name)}</button>
                  <div class="itin-ctrl-group">
                    <button class="itin-mini-btn" data-move-up="${idx}" title="上移">↑</button>
                    <button class="itin-mini-btn" data-move-down="${idx}" title="下移">↓</button>
                    <button class="itin-mini-btn" data-del-item="${idx}" title="删除">✕</button>
                  </div>
                </div>
                <input class="itin-note-input" type="text" value="${escapeHtml(item.note)}" placeholder="添加备注（如交通方式、必吃菜品）..." data-edit-note="${idx}" />
              </div>
            `;
          })
          .join("")
      : dayItems.length
        ? `<div class="empty-state">没有匹配的安排。清空搜索可以看到这一天的全部地点。</div>`
        : `<div class="empty-state">这一天还是空的。在下面搜店名或景点，点一下就排进来。</div>`;

    const keepScroll = sidebarList.scrollTop;
    const adderWasFocused = document.activeElement && document.activeElement.id === "add-place-input";

    sidebarList.innerHTML = `
      <div class="itinerary-toolbar">
        <div class="day-tabs">
          <button type="button" class="day-btn ${state.activeDay === 1 ? "active" : ""}" data-day="1">
            <span class="day-name">Day 1 明天</span>
            <span class="day-sub">12:30落地 · ${dayCount(1)}站</span>
          </button>
          <button type="button" class="day-btn ${state.activeDay === 2 ? "active" : ""}" data-day="2">
            <span class="day-name">Day 2 全天</span>
            <span class="day-sub">深度游 · ${dayCount(2)}站</span>
          </button>
          <button type="button" class="day-btn ${state.activeDay === 3 ? "active" : ""}" data-day="3">
            <span class="day-name">Day 3 返程</span>
            <span class="day-sub">14:00起飞 · ${dayCount(3)}站</span>
          </button>
        </div>

        <div class="preset-row">
          <select class="preset-select" id="preset-select" title="选择预设行程方案">
            ${presetOptions}
          </select>
          ${presetActions}
          ${undoPlan ? `<button type="button" class="itin-btn" id="undo-plan-btn">撤销上次套用</button>` : ""}
        </div>

        <div class="itin-action-row">
          <button class="itin-btn primary" id="draw-day-route-btn">🗺️ 画出 Day ${state.activeDay} 路线</button>
          <button class="itin-btn" id="copy-itin-btn">📋 复制三天行程</button>
        </div>
      </div>

      <div class="itin-add-box">
        <div class="itin-add-title">加入 Day ${state.activeDay}</div>
        <input id="add-place-input" type="text" enterkeyhint="search" autocomplete="off" placeholder="搜索店名、景点，点一下加入今天" value="${escapeHtml(state.placeQuery)}" />
        <div class="time-chips" role="group" aria-label="出发时间">${timeChips}</div>
        <div class="place-results" id="place-results">${suggestionHtml}</div>
      </div>

      ${cardsHtml}
    `;

    const adder = document.getElementById("add-place-input");

    sidebarList.querySelectorAll(".day-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeDay = Number(btn.dataset.day);
        state.placeQuery = "";
        state.confirmPreset = false;
        renderItineraryTab();
      });
    });

    const presetSelect = document.getElementById("preset-select");
    presetSelect.addEventListener("change", () => {
      state.pickedPreset = presetSelect.value;
      state.confirmPreset = false;
      renderItineraryTab();
    });

    const applyPresetBtn = document.getElementById("apply-preset-btn");
    if (applyPresetBtn) {
      applyPresetBtn.addEventListener("click", () => {
        const key = state.pickedPreset;
        const next = clonePreset(key);
        if (JSON.stringify(next) === JSON.stringify(state.itinerary)) {
          showToast("三天安排已经是这个方案");
          return;
        }
        state.activePreset = key;
        state.confirmPreset = true;
        renderItineraryTab();
      });
    }

    const confirmPresetBtn = document.getElementById("confirm-preset-btn");
    if (confirmPresetBtn) {
      confirmPresetBtn.addEventListener("click", () => {
        const key = state.pickedPreset;
        undoPlan = JSON.parse(JSON.stringify(state.itinerary));
        state.activePreset = key;
        state.confirmPreset = false;
        state.itinerary = clonePreset(key);
        saveItinerary();
        showToast("已覆盖三天安排，可以撤销");
        renderItineraryTab();
      });
    }

    const cancelPresetBtn = document.getElementById("cancel-preset-btn");
    if (cancelPresetBtn) {
      cancelPresetBtn.addEventListener("click", () => {
        state.confirmPreset = false;
        renderItineraryTab();
      });
    }

    const undoBtn = document.getElementById("undo-plan-btn");
    if (undoBtn) {
      undoBtn.addEventListener("click", () => {
        if (!undoPlan) return;
        state.itinerary = undoPlan;
        undoPlan = null;
        state.confirmPreset = false;
        saveItinerary();
        showToast("已恢复覆盖前的三天安排");
        renderItineraryTab();
      });
    }

    document.getElementById("draw-day-route-btn").addEventListener("click", () => {
      drawDayRoute(state.activeDay);
    });

    document.getElementById("copy-itin-btn").addEventListener("click", async () => {
      const lines = [1, 2, 3].map((d) => {
        const header = d === 1 ? "【Day 1 明天 · 12:30落地 + SVT演唱会】" : d === 2 ? "【Day 2 · 澳门全天深度游】" : "【Day 3 · 14:00返程】";
        const body = (state.itinerary[d] || [])
          .map((it, i) => `${i + 1}. ${it.time} ${poiById[it.poiId]?.name || it.poiId}${it.note ? `（${it.note}）` : ""}`)
          .join("\n");
        return `${header}\n${body}`;
      });
      const text = lines.join("\n\n");
      try {
        await navigator.clipboard.writeText(text);
        const btn = document.getElementById("copy-itin-btn");
        btn.textContent = "✓ 已复制";
        setTimeout(() => { btn.textContent = "📋 复制三天行程"; }, 1500);
      } catch (e) {
        alert(text);
      }
    });

    function pickPlace(poiId) {
      const exists = (state.itinerary[state.activeDay] || []).some((item) => item.poiId === poiId);
      state.skipAdderFocus = true;
      state.adderOpen = false;
      state.placeQuery = "";
      if (exists) {
        highlightStopIdx = state.itinerary[state.activeDay].findIndex((item) => item.poiId === poiId);
        showToast(`Day ${state.activeDay} 里已经有这个地点`);
        renderItineraryTab();
        return;
      }
      if (!addStop(poiId, state.placeTime)) return;
      showToast(`已加入 Day ${state.activeDay} · ${state.placeTime}`);
      renderItineraryTab();
    }

    sidebarList.querySelectorAll("[data-place-time]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.placeTime = btn.dataset.placeTime;
        renderItineraryTab();
      });
    });

    sidebarList.querySelectorAll("[data-pick-poi]").forEach((btn) => {
      btn.addEventListener("pointerdown", (event) => event.preventDefault());
      btn.addEventListener("click", () => pickPlace(btn.dataset.pickPoi));
    });

    let adderBlurTimer = 0;
    adder.addEventListener("focus", () => {
      if (state.adderOpen) return;
      state.adderOpen = true;
      renderItineraryTab();
    });
    adder.addEventListener("blur", () => {
      clearTimeout(adderBlurTimer);
      adderBlurTimer = setTimeout(() => {
        if (document.activeElement && document.activeElement.id === "add-place-input") return;
        if (!state.adderOpen && !state.placeQuery) return;
        state.adderOpen = false;
        renderItineraryTab();
      }, 220);
    });

    let placeTimer = 0;
    let placeComposing = false;
    adder.addEventListener("compositionstart", () => { placeComposing = true; });
    adder.addEventListener("compositionend", () => {
      placeComposing = false;
      state.placeQuery = adder.value;
      renderItineraryTab();
    });
    adder.addEventListener("input", () => {
      if (placeComposing) return;
      clearTimeout(placeTimer);
      placeTimer = setTimeout(() => {
        state.placeQuery = adder.value;
        renderItineraryTab();
      }, 120);
    });
    adder.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      const first = suggestPlaces(adder.value).find((poi) => !onDay.has(poi.id));
      if (first) pickPlace(first.id);
    });

    sidebarList.querySelectorAll("[data-itin-focus]").forEach((btn) => {
      btn.addEventListener("click", () => focusPoi(btn.dataset.itinFocus));
    });

    sidebarList.querySelectorAll("[data-edit-time]").forEach((inp) => {
      inp.addEventListener("change", () => {
        const idx = Number(inp.dataset.editTime);
        undoPlan = null;
        state.itinerary[state.activeDay][idx].time = inp.value;
        saveItinerary();
      });
    });

    sidebarList.querySelectorAll("[data-edit-note]").forEach((inp) => {
      inp.addEventListener("change", () => {
        const idx = Number(inp.dataset.editNote);
        undoPlan = null;
        state.itinerary[state.activeDay][idx].note = inp.value;
        saveItinerary();
      });
    });

    sidebarList.querySelectorAll("[data-move-up]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.moveUp);
        const arr = state.itinerary[state.activeDay];
        if (idx > 0) {
          undoPlan = null;
          [arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]];
          saveItinerary();
          renderItineraryTab();
        }
      });
    });

    sidebarList.querySelectorAll("[data-move-down]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.moveDown);
        const arr = state.itinerary[state.activeDay];
        if (idx < arr.length - 1) {
          undoPlan = null;
          [arr[idx + 1], arr[idx]] = [arr[idx], arr[idx + 1]];
          saveItinerary();
          renderItineraryTab();
        }
      });
    });

    sidebarList.querySelectorAll("[data-del-item]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.delItem);
        undoPlan = null;
        state.itinerary[state.activeDay].splice(idx, 1);
        saveItinerary();
        renderItineraryTab();
      });
    });

    listSig = currentListSig();
    syncCounts();
    syncMobileSheetLabel();
    syncSearchPlaceholder();

    if (highlightStopIdx != null) {
      const card = sidebarList.querySelector(`.itin-card[data-itin-idx="${highlightStopIdx}"]`);
      if (card) card.scrollIntoView({ block: "nearest", behavior: motionDuration(0.2) ? "smooth" : "auto" });
      highlightStopIdx = null;
    } else {
      sidebarList.scrollTop = keepScroll;
    }

    const nextAdder = document.getElementById("add-place-input");
    if (adderWasFocused && nextAdder && !state.skipAdderFocus) {
      nextAdder.focus();
      const pos = nextAdder.value.length;
      nextAdder.setSelectionRange(pos, pos);
    }
    state.skipAdderFocus = false;
  }

  function syncFilterChips() {
    document.querySelectorAll("#area-filters .chip").forEach((c) => {
      const on = c.dataset.area === state.area;
      c.classList.toggle("active", on);
      c.setAttribute("aria-pressed", String(on));
    });
    document.querySelectorAll("#category-filters .chip").forEach((c) => {
      const on = c.dataset.category === state.category;
      c.classList.toggle("active", on);
      c.setAttribute("aria-pressed", String(on));
    });
  }

  function clearRouteButtons() {
    document.querySelectorAll(".route-btn[data-route]").forEach((btn) => {
      btn.classList.remove("active");
      btn.setAttribute("aria-pressed", "false");
    });
  }

  function toggleRoute(routeKey) {
    routeLayer.clearLayers();
    clearRouteButtons();

    if (state.activeRoute === routeKey) {
      state.activeRoute = null;
      state.overlayPoiIds = [];
      renderMarkers();
      return;
    }

    const route = MACAU_ROUTES[routeKey];
    if (!route) return;
    state.activeRoute = routeKey;
    state.overlayPoiIds = route.poiIds.slice();
    renderMarkers();

    const btn = document.querySelector(`.route-btn[data-route="${routeKey}"]`);
    if (btn) {
      btn.classList.add("active");
      btn.setAttribute("aria-pressed", "true");
    }

    const latlngs = route.poiIds
      .map((id) => poiById[id])
      .filter(Boolean)
      .map((p) => [p.lat, p.lng]);

    if (latlngs.length > 1) {
      const line = L.polyline(latlngs, {
        color: route.color,
        weight: 4,
        opacity: 0.85,
        dashArray: "8, 6"
      }).addTo(routeLayer);

      route.poiIds.forEach((id, i) => {
        const p = poiById[id];
        if (!p) return;
        L.circleMarker([p.lat, p.lng], {
          radius: 7,
          fillColor: route.color,
          color: "#fff",
          weight: 2,
          fillOpacity: 1
        })
          .bindTooltip(`${i + 1}. ${p.name}`, { direction: "top" })
          .addTo(routeLayer);
      });

      map.flyToBounds(line.getBounds(), mapFitOptions(15));
    }
  }

  function selectTab(tab) {
    if (state.tab === tab) {
      renderSidebar();
      return;
    }
    state.tab = tab;
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      const on = btn.dataset.tab === tab;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-selected", String(on));
    });
    sidebarList.scrollTop = 0;
    if (tab !== "itinerary") renderMarkers();
    if (isMobile()) {
      sidebar.classList.remove("collapsed");
    }
    syncSearchPlaceholder();
    renderSidebar();
  }

  function forgetTransientPins() {
    state.pinnedPoiId = null;
    state.highlightedPoiIds = [];
    state.selectedPoiId = null;
    state.selectedNoteId = null;
  }

  function applySearch() {
    state.search = searchInput.value;
    clearSearchBtn.classList.toggle("hidden", !state.search);
    if (state.tab !== "itinerary") {
      forgetTransientPins();
      renderMarkers();
    }
    renderSidebar();
  }

  // Event listeners
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.tab === state.tab) return;
      forgetTransientPins();
      selectTab(btn.dataset.tab);
    });
  });

  document.querySelectorAll("[data-plan-day]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeDay = Number(btn.dataset.planDay);
      syncPlanDayBar();
      if (state.tab === "nodes") renderSidebar({ preserveScroll: true });
    });
  });

  document.getElementById("map-toast").addEventListener("click", () => {
    if (!toastAction) return;
    const action = toastAction;
    toastAction = null;
    document.getElementById("map-toast").classList.add("hidden");
    action();
  });

  document.querySelectorAll("#area-filters .chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      state.area = chip.dataset.area;
      forgetTransientPins();
      syncFilterChips();
      renderMarkers();
      renderSidebar();
    });
  });

  document.querySelectorAll("#category-filters .chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      state.category = chip.dataset.category;
      forgetTransientPins();
      syncFilterChips();
      renderMarkers();
      renderSidebar();
    });
  });

  searchInput.addEventListener("compositionstart", () => {
    composing = true;
  });

  searchInput.addEventListener("compositionend", () => {
    composing = false;
    clearTimeout(searchTimer);
    applySearch();
  });

  searchInput.addEventListener("input", () => {
    clearSearchBtn.classList.toggle("hidden", !searchInput.value);
    if (composing) return;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(applySearch, 160);
  });

  clearSearchBtn.addEventListener("click", () => {
    searchInput.value = "";
    clearTimeout(searchTimer);
    applySearch();
    searchInput.focus();
  });

  document.querySelectorAll(".route-btn[data-route]").forEach((btn) => {
    const route = MACAU_ROUTES[btn.dataset.route];
    if (route) btn.style.setProperty("--route-color", route.color);
    btn.setAttribute("aria-pressed", "false");
    btn.addEventListener("click", () => {
      toggleRoute(btn.dataset.route);
    });
  });

  document.getElementById("reset-view-btn").addEventListener("click", () => {
    state.activeRoute = null;
    state.overlayPoiIds = [];
    state.area = "all";
    state.category = "all";
    state.search = "";
    forgetTransientPins();
    searchInput.value = "";
    clearSearchBtn.classList.add("hidden");
    routeLayer.clearLayers();
    clearRouteButtons();
    syncFilterChips();
    renderMarkers();
    renderSidebar();
    map.flyTo(HOME.center, HOME.zoom, { duration: motionDuration(0.45) });
  });

  sidebarList.addEventListener("click", (event) => {
    if (event.target.closest("a, input, select, textarea")) return;
    const openPlan = event.target.closest("[data-open-plan]");
    if (openPlan) {
      const poiId = openPlan.dataset.openPlan;
      highlightStopIdx = (state.itinerary[state.activeDay] || []).findIndex((item) => item.poiId === poiId);
      selectTab("itinerary");
      return;
    }
    const addBtn = event.target.closest("[data-add-poi]");
    if (addBtn) {
      const poiId = addBtn.dataset.addPoi;
      const added = addStop(poiId);
      const day = state.activeDay;
      if (added) {
        showToast(`已加入 Day ${day} · 查看行程`, () => selectTab("itinerary"));
      } else {
        showToast(`Day ${day} 里已经有这个地点`, () => selectTab("itinerary"));
      }
      renderSidebar({ preserveScroll: true });
      return;
    }
    const jump = event.target.closest("[data-jump-poi]");
    if (jump) {
      focusPoi(jump.dataset.jumpPoi);
      return;
    }
    const card = event.target.closest(".node-card");
    if (card && card.dataset.poiId) {
      focusPoi(card.dataset.poiId);
      return;
    }
    const note = event.target.closest(".note-card");
    if (note && note.dataset.noteId) focusNote(note.dataset.noteId);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (document.activeElement === searchInput && searchInput.value) {
      searchInput.value = "";
      clearTimeout(searchTimer);
      applySearch();
      return;
    }
    if (isMobile() && !sidebar.classList.contains("collapsed")) {
      sidebar.classList.add("collapsed");
      syncMobileSheetLabel();
    }
  });

  let resizeTimer = 0;
  let wasMobile = isMobile();
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const mobile = isMobile();
      if (mobile && !wasMobile) sidebar.classList.add("collapsed");
      if (!mobile) {
        sidebar.classList.remove("collapsed");
        sidebar.style.transform = "";
      }
      wasMobile = mobile;
      if (mobile) sheetTravel();
      map.invalidateSize();
      syncMobileSheetLabel();
    }, 150);
  });

  function sheetTravel() {
    const peek = sheetHandle ? sheetHandle.offsetHeight : 64;
    if (peek > 0) sidebar.style.setProperty("--sheet-peek", `${Math.ceil(peek)}px`);
    return Math.max(0, sidebar.offsetHeight - peek);
  }

  function snapSheet(collapse) {
    sidebar.classList.remove("dragging");
    sidebar.style.transition = "none";
    sidebar.classList.toggle("collapsed", collapse);
    sheetTravel();
    sidebar.getBoundingClientRect();
    sidebar.style.transition = "";
    sidebar.style.transform = "";
    syncMobileSheetLabel();
  }

  function bindSheetGestures() {
    if (!sheetHandle) return;
    let gesture = null;

    function begin(startY, startOffset) {
      gesture = {
        startY,
        startOffset,
        offset: startOffset,
        lastY: startY,
        lastT: performance.now(),
        velocity: 0,
        moved: false
      };
      sidebar.classList.add("dragging");
      sidebar.style.transform = `translateY(${startOffset}px)`;
    }

    function moveTo(clientY) {
      if (!gesture) return;
      const dy = clientY - gesture.startY;
      if (Math.abs(dy) > 6) gesture.moved = true;
      const max = sheetTravel();
      const next = Math.min(max, Math.max(0, gesture.startOffset + dy));
      const now = performance.now();
      const dt = Math.max(1, now - gesture.lastT);
      gesture.velocity = (clientY - gesture.lastY) / dt;
      gesture.lastY = clientY;
      gesture.lastT = now;
      gesture.offset = next;
      sidebar.style.transform = `translateY(${next}px)`;
    }

    function finish() {
      if (!gesture) return;
      const max = sheetTravel();
      const { offset, moved, velocity } = gesture;
      gesture = null;
      if (!moved) {
        snapSheet(!sidebar.classList.contains("collapsed"));
        return;
      }
      const collapse = velocity > 0.55 || (velocity >= -0.25 && offset > max * 0.34);
      snapSheet(collapse);
    }

    sheetHandle.addEventListener("pointerdown", (event) => {
      if (!isMobile() || event.button > 0) return;
      event.preventDefault();
      const startOffset = sidebar.classList.contains("collapsed") ? sheetTravel() : 0;
      begin(event.clientY, startOffset);
      sheetHandle.setPointerCapture(event.pointerId);
    });
    sheetHandle.addEventListener("pointermove", (event) => {
      if (!gesture || !sheetHandle.hasPointerCapture(event.pointerId)) return;
      moveTo(event.clientY);
    });
    sheetHandle.addEventListener("pointerup", finish);
    sheetHandle.addEventListener("pointercancel", finish);

    let pull = null;
    sidebarList.addEventListener("touchstart", (event) => {
      if (!isMobile() || event.touches.length !== 1 || sidebar.classList.contains("collapsed")) return;
      pull = { y: event.touches[0].clientY, active: false };
    }, { passive: true });
    sidebarList.addEventListener("touchmove", (event) => {
      if (!pull || event.touches.length !== 1) return;
      const y = event.touches[0].clientY;
      const dy = y - pull.y;
      if (!pull.active) {
        if (sidebarList.scrollTop > 1 || dy < 10) return;
        pull.active = true;
        begin(pull.y, 0);
      }
      event.preventDefault();
      moveTo(y);
    }, { passive: false });
    function endPull() {
      if (!pull) return;
      const active = pull.active;
      pull = null;
      if (active) finish();
    }
    sidebarList.addEventListener("touchend", endPull);
    sidebarList.addEventListener("touchcancel", endPull);
  }

  bindSheetGestures();
  if (isMobile()) sheetTravel();

  if (mobileToggleBtn) {
    mobileToggleBtn.addEventListener("click", () => {
      if (!isMobile()) return;
      snapSheet(!sidebar.classList.contains("collapsed"));
    });
  }

  searchInput.addEventListener("focus", () => {
    if (window.innerWidth <= 820 && sidebar.classList.contains("collapsed")) {
      sidebar.classList.remove("collapsed");
      syncMobileSheetLabel();
    }
  });

  map.on("zoomend", () => syncPinSelection(false));
  if (typeof clusterLayer.on === "function") {
    clusterLayer.on("spiderfied", () => syncPinSelection(false));
  }

  // Initial render
  syncFilterChips();
  requestAnimationFrame(() => map.invalidateSize());
  renderMarkers();
  renderSidebar();
})();
