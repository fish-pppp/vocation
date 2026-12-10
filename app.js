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

  const state = {
    tab: "nodes",
    area: "all",
    category: "all",
    search: "",
    selectedPoiId: null,
    activeRoute: null
  };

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

  function buildPopupHtml(poi) {
    const amapUrl = `https://uri.amap.com/marker?position=${poi.lng},${poi.lat}&name=${encodeURIComponent(poi.name)}`;
    const gmapUrl = `https://www.google.com/maps/search/?api=1&query=${poi.lat},${poi.lng}`;
    const noteLinks = poi.noteIds
      .map((nid, idx) => {
        const note = noteById[nid];
        if (!note) return "";
        return `<a class="popup-btn xhs" href="${escapeHtml(note.url)}" target="_blank" rel="noopener">📕 来源笔记${poi.noteIds.length > 1 ? idx + 1 : ""}</a>`;
      })
      .join("");

    return `
      <div class="popup-box">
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

          return `
            <article class="node-card ${isSelected}" data-poi-id="${poi.id}">
              <div class="card-top">
                <h3 class="node-title">${CATEGORY_EMOJI[poi.category] || "📍"} ${escapeHtml(poi.name)}</h3>
                <span class="cat-pill ${poi.category}">${escapeHtml(poi.categoryLabel)}</span>
              </div>
              <div class="node-meta">${escapeHtml(poi.areaLabel)} · ${escapeHtml(poi.address)}</div>
              <p class="node-desc">${escapeHtml(poi.desc)}</p>
              <div class="node-sources">${noteLinks}</div>
            </article>
          `;
        })
        .join("");

      sidebarList.querySelectorAll(".node-card").forEach((card) => {
        card.addEventListener("click", () => {
          focusPoi(card.dataset.poiId);
        });
      });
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
