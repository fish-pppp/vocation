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
    activeRoute: null,
    activeDay: 1,
    activePreset: "balanced",
    itinerary: null
  };
  state.itinerary = loadItinerary();

  const poiById = Object.fromEntries(MACAU_POIS.map((p) => [p.id, p]));
  const noteById = Object.fromEntries(XHS_NOTES.map((n) => [n.id, n]));

  // Initialize Leaflet map centered on Macau
  const map = L.map("map", {
    center: [22.172, 113.553],
    zoom: 13,
    zoomControl: true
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

  const markersLayer = L.layerGroup().addTo(map);
  const routeLayer = L.layerGroup().addTo(map);
  const markerByPoiId = {};

  // DOM refs
  const sidebar = document.getElementById("sidebar");
  const sidebarList = document.getElementById("sidebar-list");
  const nodeCountEl = document.getElementById("node-count");
  const searchInput = document.getElementById("search-input");
  const clearSearchBtn = document.getElementById("clear-search");
  const nodeFiltersEl = document.getElementById("node-filters");
  const mobileToggleBtn = document.getElementById("mobile-toggle-btn");
  const sheetHandle = document.getElementById("sheet-handle");
  const sheetHandleText = document.getElementById("sheet-handle-text");

  function syncMobileSheetLabel() {
    if (!sheetHandleText) return;
    const isCollapsed = sidebar.classList.contains("collapsed");
    if (isCollapsed) {
      sheetHandleText.textContent = `📍 展开节点与笔记 (${MACAU_POIS.length} 个点位)`;
    } else {
      sheetHandleText.textContent = "🗺️ 收起列表 · 查看地图";
    }
  }

  if (window.innerWidth <= 820) {
    sidebar.classList.add("collapsed");
  }
  syncMobileSheetLabel();

  nodeCountEl.textContent = String(MACAU_POIS.length);

  function createPinIcon(poi) {
    const emoji = CATEGORY_EMOJI[poi.category] || "📍";
    const size = poi.featured ? 38 : 30;
    const cls = poi.featured ? `custom-pin ${poi.category} featured` : `custom-pin ${poi.category}`;
    return L.divIcon({
      className: "",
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
    const amapUrl = `https://uri.amap.com/marker?position=${poi.lng},${poi.lat}&name=${encodeURIComponent(poi.name)}`;
    const gmapUrl = `https://www.google.com/maps/search/?api=1&query=${poi.lat},${poi.lng}`;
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
        <div class="popup-actions">
          <a class="popup-btn amap" href="${amapUrl}" target="_blank" rel="noopener">高德导航</a>
          <a class="popup-btn gmap" href="${gmapUrl}" target="_blank" rel="noopener">Google Maps</a>
          ${noteLinks}
        </div>
      </div>
    `;
  }

  function getFilteredPois() {
    const q = state.search.trim().toLowerCase();
    return MACAU_POIS.filter((poi) => {
      if (state.area !== "all" && poi.area !== state.area) return false;
      if (state.category !== "all" && poi.category !== state.category) return false;
      if (!q) return true;
      const noteText = poi.noteIds
        .map((id) => noteById[id]?.title || "")
        .join(" ")
        .toLowerCase();
      return (
        poi.name.toLowerCase().includes(q) ||
        poi.address.toLowerCase().includes(q) ||
        poi.desc.toLowerCase().includes(q) ||
        poi.areaLabel.toLowerCase().includes(q) ||
        noteText.includes(q)
      );
    });
  }

  function getFilteredNotes() {
    const q = state.search.trim().toLowerCase();
    if (!q) return XHS_NOTES;
    return XHS_NOTES.filter((note) => {
      const poiNames = note.poiIds.map((id) => poiById[id]?.name || "").join(" ").toLowerCase();
      return (
        note.title.toLowerCase().includes(q) ||
        note.author.toLowerCase().includes(q) ||
        note.desc.toLowerCase().includes(q) ||
        poiNames.includes(q)
      );
    });
  }

  function focusPoi(poiId) {
    const poi = poiById[poiId];
    if (!poi) return;
    state.selectedPoiId = poiId;

    // Ensure marker is visible even if filtered out
    if (!markerByPoiId[poiId]) {
      state.area = "all";
      state.category = "all";
      syncFilterChips();
      renderMarkers();
    }

    map.flyTo([poi.lat, poi.lng], 16, { duration: 0.6 });
    const marker = markerByPoiId[poiId];
    if (marker) {
      marker.openPopup();
    }
    renderSidebar();

    if (window.innerWidth <= 820) {
      sidebar.classList.add("collapsed");
      syncMobileSheetLabel();
    }
  }

  function renderMarkers() {
    markersLayer.clearLayers();
    Object.keys(markerByPoiId).forEach((k) => delete markerByPoiId[k]);

    const pois = getFilteredPois();
    pois.forEach((poi) => {
      const marker = L.marker([poi.lat, poi.lng], {
        icon: createPinIcon(poi),
        title: poi.name,
        zIndexOffset: poi.featured ? 1000 : 0
      });
      if (poi.badgeLabel) {
        marker.bindTooltip(poi.badgeLabel, {
          permanent: true,
          direction: "top",
          className: "pin-label",
          offset: [0, -36]
        });
      }
      marker.bindPopup(buildPopupHtml(poi), {
        maxWidth: window.innerWidth <= 820 ? 250 : 300,
        autoPanPaddingTopLeft: [20, 70]
      });
      marker.on("click", () => {
        state.selectedPoiId = poi.id;
        renderSidebar();
        const card = document.querySelector(`[data-poi-id="${poi.id}"]`);
        if (card) {
          card.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
      });
      marker.addTo(markersLayer);
      markerByPoiId[poi.id] = marker;
    });
  }

  function renderSidebar() {
    if (state.tab === "nodes") {
      nodeFiltersEl.classList.remove("hidden");
      const pois = getFilteredPois();
      if (pois.length === 0) {
        sidebarList.innerHTML = `<div class="empty-state">没有找到匹配的地图节点，试试清空搜索或切换筛选条件。</div>`;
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
                <button class="add-to-day-btn" data-add-poi="${poi.id}">+ 加入 Day ${state.activeDay}</button>
                ${noteLinks}
              </div>
            </article>
          `;
        })
        .join("");

      sidebarList.querySelectorAll("[data-add-poi]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const pid = btn.dataset.addPoi;
          state.itinerary[state.activeDay].push({
            poiId: pid,
            time: "待定",
            note: poiById[pid]?.desc?.slice(0, 32) || ""
          });
          saveItinerary();
          btn.textContent = `✓ 已加入 Day ${state.activeDay}`;
          setTimeout(() => {
            btn.textContent = `+ 加入 Day ${state.activeDay}`;
          }, 1200);
        });
      });

      sidebarList.querySelectorAll(".node-card").forEach((card) => {
        card.addEventListener("click", () => {
          focusPoi(card.dataset.poiId);
        });
      });
    } else if (state.tab === "itinerary") {
      nodeFiltersEl.classList.add("hidden");
      renderItineraryTab();
    } else {
      nodeFiltersEl.classList.add("hidden");
      const notes = getFilteredNotes();
      if (notes.length === 0) {
        sidebarList.innerHTML = `<div class="empty-state">没有找到匹配的收藏笔记。</div>`;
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

          return `
            <article class="note-card">
              <div class="note-card-inner">
                <img class="note-thumb" src="${escapeHtml(note.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none'" />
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

      sidebarList.querySelectorAll("[data-jump-poi]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          focusPoi(btn.dataset.jumpPoi);
        });
      });
    }
  }

  function drawDayRoute(dayNum) {
    routeLayer.clearLayers();
    state.activeRoute = null;
    document.querySelectorAll(".route-btn[data-route]").forEach((b) => b.classList.remove("active"));

    const items = state.itinerary[dayNum] || [];
    const latlngs = items
      .map((item) => poiById[item.poiId])
      .filter(Boolean)
      .map((p) => [p.lat, p.lng]);

    if (latlngs.length === 0) return;

    if (latlngs.length > 1) {
      const line = L.polyline(latlngs, {
        color: "#e11d48",
        weight: 4,
        opacity: 0.88,
        dashArray: "8, 6"
      }).addTo(routeLayer);
      map.fitBounds(line.getBounds(), { padding: [55, 55] });
    } else {
      map.flyTo(latlngs[0], 15, { duration: 0.6 });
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

  function renderItineraryTab() {
    const dayItems = state.itinerary[state.activeDay] || [];
    const presetOptions = Object.entries(ITINERARY_PRESETS)
      .map(([k, v]) => `<option value="${k}" ${state.activePreset === k ? "selected" : ""}>${escapeHtml(v.label)}</option>`)
      .join("");

    const poiOptions = MACAU_POIS.map(
      (p) => `<option value="${p.id}">${CATEGORY_EMOJI[p.category] || "📍"} ${escapeHtml(p.name)} (${escapeHtml(p.areaLabel)})</option>`
    ).join("");

    const cardsHtml = dayItems.length
      ? dayItems
          .map((item, idx) => {
            const poi = poiById[item.poiId];
            if (!poi) return "";
            return `
              <div class="itin-card" data-itin-idx="${idx}">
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
      : `<div class="empty-state">这一天还没有安排地点，可以从下方添加或切换预设方案。</div>`;

    sidebarList.innerHTML = `
      <div class="itinerary-toolbar">
        <div class="day-tabs">
          <button class="day-btn ${state.activeDay === 1 ? "active" : ""}" data-day="1">
            <span class="day-name">Day 1 明天</span>
            <span class="day-sub">12:30落地·演唱会</span>
          </button>
          <button class="day-btn ${state.activeDay === 2 ? "active" : ""}" data-day="2">
            <span class="day-name">Day 2 全天</span>
            <span class="day-sub">自由深度游</span>
          </button>
          <button class="day-btn ${state.activeDay === 3 ? "active" : ""}" data-day="3">
            <span class="day-name">Day 3 返程</span>
            <span class="day-sub">14:00起飞</span>
          </button>
        </div>

        <div class="preset-row">
          <select class="preset-select" id="preset-select" title="选择预设行程方案">
            ${presetOptions}
          </select>
          <button class="itin-btn" id="apply-preset-btn">套用方案</button>
        </div>

        <div class="itin-action-row">
          <button class="itin-btn primary" id="draw-day-route-btn">🗺️ 画出 Day ${state.activeDay} 路线</button>
          <button class="itin-btn" id="copy-itin-btn">📋 复制三天行程</button>
        </div>
      </div>

      ${cardsHtml}

      <div class="itin-add-box">
        <div style="font-size:12px;font-weight:700;color:#be123c;">➕ 添加地点到 Day ${state.activeDay}（或去「地图节点」点加入）</div>
        <div class="itin-add-row">
          <select id="add-poi-select">${poiOptions}</select>
          <button class="itin-btn primary" id="add-poi-confirm-btn">添加</button>
        </div>
      </div>
    `;

    sidebarList.querySelectorAll(".day-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeDay = Number(btn.dataset.day);
        renderItineraryTab();
      });
    });

    document.getElementById("apply-preset-btn").addEventListener("click", () => {
      const key = document.getElementById("preset-select").value;
      state.activePreset = key;
      state.itinerary = clonePreset(key);
      saveItinerary();
      renderItineraryTab();
    });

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

    document.getElementById("add-poi-confirm-btn").addEventListener("click", () => {
      const pid = document.getElementById("add-poi-select").value;
      if (!pid) return;
      state.itinerary[state.activeDay].push({
        poiId: pid,
        time: "待定",
        note: poiById[pid]?.desc?.slice(0, 32) || ""
      });
      saveItinerary();
      renderItineraryTab();
    });

    sidebarList.querySelectorAll("[data-itin-focus]").forEach((btn) => {
      btn.addEventListener("click", () => focusPoi(btn.dataset.itinFocus));
    });

    sidebarList.querySelectorAll("[data-edit-time]").forEach((inp) => {
      inp.addEventListener("change", () => {
        const idx = Number(inp.dataset.editTime);
        state.itinerary[state.activeDay][idx].time = inp.value;
        saveItinerary();
      });
    });

    sidebarList.querySelectorAll("[data-edit-note]").forEach((inp) => {
      inp.addEventListener("change", () => {
        const idx = Number(inp.dataset.editNote);
        state.itinerary[state.activeDay][idx].note = inp.value;
        saveItinerary();
      });
    });

    sidebarList.querySelectorAll("[data-move-up]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.moveUp);
        const arr = state.itinerary[state.activeDay];
        if (idx > 0) {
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
          [arr[idx + 1], arr[idx]] = [arr[idx], arr[idx + 1]];
          saveItinerary();
          renderItineraryTab();
        }
      });
    });

    sidebarList.querySelectorAll("[data-del-item]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.delItem);
        state.itinerary[state.activeDay].splice(idx, 1);
        saveItinerary();
        renderItineraryTab();
      });
    });
  }

  function syncFilterChips() {
    document.querySelectorAll("#area-filters .chip").forEach((c) => {
      c.classList.toggle("active", c.dataset.area === state.area);
    });
    document.querySelectorAll("#category-filters .chip").forEach((c) => {
      c.classList.toggle("active", c.dataset.category === state.category);
    });
  }

  function toggleRoute(routeKey) {
    routeLayer.clearLayers();
    document.querySelectorAll(".route-btn[data-route]").forEach((b) => {
      b.classList.remove("active");
    });

    if (state.activeRoute === routeKey) {
      state.activeRoute = null;
      return;
    }

    const route = MACAU_ROUTES[routeKey];
    if (!route) return;
    state.activeRoute = routeKey;

    const btn = document.querySelector(`.route-btn[data-route="${routeKey}"]`);
    if (btn) btn.classList.add("active");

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

      // Add numbered sequence badges along the route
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

      map.fitBounds(line.getBounds(), { padding: [45, 45] });
    }
  }

  // Event listeners
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.tab = btn.dataset.tab;
      document.querySelectorAll(".tab-btn").forEach((b) => {
        const isActive = b === btn;
        b.classList.toggle("active", isActive);
        b.setAttribute("aria-selected", String(isActive));
      });
      sidebarList.scrollTop = 0;
      renderSidebar();
    });
  });

  document.querySelectorAll("#area-filters .chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      state.area = chip.dataset.area;
      syncFilterChips();
      renderMarkers();
      renderSidebar();
    });
  });

  document.querySelectorAll("#category-filters .chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      state.category = chip.dataset.category;
      syncFilterChips();
      renderMarkers();
      renderSidebar();
    });
  });

  searchInput.addEventListener("input", () => {
    state.search = searchInput.value;
    clearSearchBtn.classList.toggle("hidden", !state.search);
    renderMarkers();
    renderSidebar();
  });

  clearSearchBtn.addEventListener("click", () => {
    searchInput.value = "";
    state.search = "";
    clearSearchBtn.classList.add("hidden");
    renderMarkers();
    renderSidebar();
  });

  document.querySelectorAll(".route-btn[data-route]").forEach((btn) => {
    btn.addEventListener("click", () => {
      toggleRoute(btn.dataset.route);
    });
  });

  document.getElementById("reset-view-btn").addEventListener("click", () => {
    state.activeRoute = null;
    routeLayer.clearLayers();
    document.querySelectorAll(".route-btn[data-route]").forEach((b) => b.classList.remove("active"));
    map.flyTo([22.172, 113.553], 13, { duration: 0.6 });
  });

  if (mobileToggleBtn) {
    mobileToggleBtn.addEventListener("click", () => {
      sidebar.classList.toggle("collapsed");
      syncMobileSheetLabel();
    });
  }

  if (sheetHandle) {
    sheetHandle.addEventListener("click", () => {
      sidebar.classList.toggle("collapsed");
      syncMobileSheetLabel();
    });
  }

  searchInput.addEventListener("focus", () => {
    if (window.innerWidth <= 820 && sidebar.classList.contains("collapsed")) {
      sidebar.classList.remove("collapsed");
      syncMobileSheetLabel();
    }
  });

  // Initial render
  renderMarkers();
  renderSidebar();
})();
