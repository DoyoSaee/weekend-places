const STYLE = "https://tiles.openfreemap.org/styles/liberty";
const NOMINATIM = "https://nominatim.openstreetmap.org/search";

// 지역 전체 범위 [서남, 동북] — 미니맵·빈 지역 보기에 쓴다
const REGION_BOUNDS = {
  서울: [[126.76, 37.41], [127.19, 37.72]],
  부산: [[128.75, 34.98], [129.32, 35.40]],
  강릉: [[128.68, 37.48], [129.12, 37.92]],
  경기도: [[126.37, 36.89], [127.85, 38.30]],
  제주: [[126.1, 33.1], [127.0, 33.6]],
};

const tabsEl = document.querySelector(".region-tabs");
const listEl = document.querySelector(".card-list");
const searchInput = document.querySelector(".search-input");
const searchClear = document.querySelector(".search-clear");
const searchSpinner = document.querySelector(".search-spinner");
const indoorToggle = document.querySelector(".indoor-toggle");
const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();

const map = new maplibregl.Map({
  container: "map",
  style: STYLE,
  bounds: REGION_BOUNDS["서울"],
});
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

// ── 장소 상자: 좌상단, [사진] [위치] 탭 ──
// 사진 = 위키미디어 대표 장면(데이터에 미리 넣어 둔 image), 위치 = 미니맵(지역 전체 + 큰 지도 보는 범위 상자 + 점)
const boxEl = document.createElement("div");
boxEl.className = "place-box is-hidden";
boxEl.dataset.tab = "map";
boxEl.innerHTML = `
  <div class="place-box-tabs" role="tablist" hidden>
    <button type="button" data-tab="photo" aria-pressed="false">사진</button>
    <button type="button" data-tab="map" aria-pressed="true">위치</button>
  </div>
  <div class="place-box-view">
    <figure class="place-photo"><img alt=""></figure>
    <div class="minimap" title="지역 전체 보기"></div>
  </div>
  <div class="place-caption">
    <span class="place-name"></span>
    <a class="place-credit" target="_blank" rel="noopener"></a>
  </div>`;
map.getContainer().appendChild(boxEl);
const boxTabs = boxEl.querySelector(".place-box-tabs");
const photoImg = boxEl.querySelector(".place-photo img");
const boxName = boxEl.querySelector(".place-name");
const boxCredit = boxEl.querySelector(".place-credit");
const miniEl = boxEl.querySelector(".minimap");

const mini = new maplibregl.Map({
  container: miniEl,
  style: STYLE,
  bounds: REGION_BOUNDS["서울"],
  interactive: false,
  attributionControl: false,
});
let miniReady = false;
mini.on("load", () => {
  mini.addSource("view", { type: "geojson", data: emptyFC() });
  mini.addSource("spot", { type: "geojson", data: emptyFC() });
  mini.addLayer({ id: "view-fill", type: "fill", source: "view", paint: { "fill-color": accent, "fill-opacity": 0.12 } });
  mini.addLayer({ id: "view-line", type: "line", source: "view", paint: { "line-color": accent, "line-width": 2 } });
  mini.addLayer({
    id: "spot",
    type: "circle",
    source: "spot",
    paint: { "circle-radius": 4, "circle-color": accent, "circle-stroke-color": "#fff", "circle-stroke-width": 1.5 },
  });
  miniReady = true;
  updateMini();
});

function emptyFC() {
  return { type: "FeatureCollection", features: [] };
}

const SEARCH_ICON =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';

let data = { regions: [], places: [] };
let activeRegion = null;
// 「실내만」 켜면 indoor:true 인 곳만 (지역 보기·검색 둘 다)
let indoorOnly = false;
// 지금 목록에 보이는 장소들 (지역 보기든 검색이든)
let current = { places: [], markers: [], cards: [], selected: -1 };
// 지도 검색(Nominatim) 상태
const geoCache = new Map();
let geo = { query: "", results: null, status: "idle" }; // status: idle | loading | error
let geoMarker = null;

function hasCoord(p) {
  return typeof p.lat === "number" && typeof p.lng === "number";
}

function boundsOf(places) {
  const withCoord = places.filter(hasCoord);
  if (withCoord.length === 0) return null;
  const b = new maplibregl.LngLatBounds();
  withCoord.forEach((p) => b.extend([p.lng, p.lat]));
  return b;
}

function regionView(region) {
  return boundsOf(data.places.filter((p) => p.region === region)) || REGION_BOUNDS[region] || null;
}

function setBoxTab(tab) {
  boxEl.dataset.tab = tab;
  boxTabs.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.tab === tab ? "true" : "false"));
  if (tab === "map") {
    mini.resize();
    updateMini();
  }
}
boxTabs.addEventListener("click", (e) => {
  const btn = e.target.closest("button");
  if (btn) setBoxTab(btn.dataset.tab);
});

// 사진이 있으면 사진 탭부터, 없거나 못 불러오면 위치만
function fillPlaceBox(p) {
  boxName.textContent = p.name;
  photoImg.classList.remove("is-loaded");
  if (!p.image) {
    photoImg.removeAttribute("src");
    boxTabs.hidden = true;
    setBoxTab("map");
    return;
  }
  const src = p.image.src;
  photoImg.alt = `${p.name} 사진`;
  photoImg.onload = () => {
    if (photoImg.getAttribute("src") === src) photoImg.classList.add("is-loaded");
  };
  photoImg.onerror = () => {
    if (photoImg.getAttribute("src") !== src) return;
    boxTabs.hidden = true;
    setBoxTab("map");
  };
  photoImg.src = src;
  boxCredit.href = p.image.page;
  boxCredit.textContent = `사진: ${p.image.author} · ${p.image.license}`;
  boxCredit.title = boxCredit.textContent;
  boxTabs.hidden = false;
  setBoxTab("photo");
}

function updateMini() {
  const p = current.places[current.selected];
  const show = Boolean(p && hasCoord(p));
  boxEl.classList.toggle("is-hidden", !show);
  if (!show || !miniReady) return;

  const b = map.getBounds();
  const ring = [
    [b.getWest(), b.getSouth()],
    [b.getEast(), b.getSouth()],
    [b.getEast(), b.getNorth()],
    [b.getWest(), b.getNorth()],
    [b.getWest(), b.getSouth()],
  ];
  mini.getSource("view").setData({ type: "Feature", geometry: { type: "Polygon", coordinates: [ring] } });
  mini.getSource("spot").setData({ type: "Feature", geometry: { type: "Point", coordinates: [p.lng, p.lat] } });
}
map.on("move", updateMini);

function clearGeoSelection() {
  if (geoMarker) {
    geoMarker.remove();
    geoMarker = null;
  }
  listEl.querySelectorAll(".card.is-geo.is-selected").forEach((c) => c.classList.remove("is-selected"));
}

function select(i, { scroll = false } = {}) {
  clearGeoSelection();
  current.selected = i;
  current.cards.forEach((c, j) => c.classList.toggle("is-selected", j === i));
  current.markers.forEach((m) => m.getElement().classList.toggle("is-selected", m.idx === i));
  if (i < 0) {
    updateMini();
    return;
  }

  const p = current.places[i];
  if (hasCoord(p)) {
    const area = REGION_BOUNDS[p.region] || regionView(p.region);
    if (area) mini.fitBounds(area, { padding: 8, duration: 0 });
    fillPlaceBox(p);
    map.flyTo({ center: [p.lng, p.lat], zoom: 15, duration: 1200 });
  }
  if (scroll) current.cards[i].scrollIntoView({ behavior: "smooth", block: "nearest" });
  updateMini();
}

// 미니맵을 누르면 고른 곳이 속한 지역 전체 보기
miniEl.addEventListener("click", () => {
  const p = current.places[current.selected];
  if (!p) return;
  const view = regionView(p.region);
  select(-1);
  if (view) map.fitBounds(view, { padding: 60, maxZoom: 15 });
});

function makeCard(p, i, { showRegion = false } = {}) {
  const li = document.createElement("li");
  li.className = "card";
  li.tabIndex = 0;

  const num = document.createElement("span");
  num.className = "card-num";
  num.textContent = i + 1;

  const body = document.createElement("div");
  body.className = "card-body";

  const top = document.createElement("div");
  top.className = "card-top";
  const name = document.createElement("span");
  name.className = "card-name";
  name.textContent = p.name;
  top.appendChild(name);
  if (showRegion) {
    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent = p.region;
    top.appendChild(badge);
  }
  if (p.source) {
    const src = document.createElement("a");
    src.className = "card-src";
    src.href = p.source;
    src.target = "_blank";
    src.rel = "noopener";
    src.textContent = "출처 ↗";
    src.addEventListener("click", (e) => e.stopPropagation());
    top.appendChild(src);
  }

  const sub = document.createElement("div");
  sub.className = "card-sub";
  // 실내 장소는 kind 앞에 작은 「실내」 배지
  if (p.indoor === true) {
    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent = "실내";
    sub.appendChild(badge);
  }
  sub.append(`${p.kind} · ${p.desc}`);

  body.append(top, sub);
  li.append(num, body);
  li.addEventListener("click", () => select(i));
  li.addEventListener("keydown", (e) => {
    if (e.key === "Enter") select(i);
  });
  return li;
}

function makeGeoCard(r) {
  const li = document.createElement("li");
  li.className = "card is-geo";
  li.tabIndex = 0;

  const icon = document.createElement("span");
  icon.className = "card-icon";
  icon.innerHTML = SEARCH_ICON;

  const body = document.createElement("div");
  body.className = "card-body";
  const top = document.createElement("div");
  top.className = "card-top";
  const name = document.createElement("span");
  name.className = "card-name";
  name.textContent = r.name || r.display_name.split(",")[0];
  top.appendChild(name);
  const sub = document.createElement("div");
  sub.className = "card-sub";
  sub.textContent = r.display_name;
  body.append(top, sub);
  li.append(icon, body);

  const go = () => {
    select(-1);
    li.classList.add("is-selected");
    const lngLat = [Number(r.lon), Number(r.lat)];
    const el = document.createElement("div");
    el.className = "pin is-geo";
    el.innerHTML = SEARCH_ICON;
    el.title = name.textContent;
    geoMarker = new maplibregl.Marker({ element: el }).setLngLat(lngLat).addTo(map);
    map.flyTo({ center: lngLat, zoom: 15, duration: 1200 });
  };
  li.addEventListener("click", go);
  li.addEventListener("keydown", (e) => {
    if (e.key === "Enter") go();
  });
  return li;
}

function note(text) {
  const li = document.createElement("li");
  li.className = "empty";
  li.textContent = text;
  return li;
}

// 장소 목록을 카드+핀으로 그리고, 핀이 다 보이게 맞춘다
function renderPlaces(places, { showRegion = false } = {}) {
  current.markers.forEach((m) => m.remove());
  current = { places, markers: [], cards: [], selected: -1 };
  updateMini();

  places.forEach((p, i) => {
    const card = makeCard(p, i, { showRegion });
    listEl.appendChild(card);
    current.cards.push(card);

    if (hasCoord(p)) {
      const el = document.createElement("div");
      el.className = "pin";
      el.textContent = i + 1;
      el.title = p.name;
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        select(i, { scroll: true });
      });
      const marker = new maplibregl.Marker({ element: el }).setLngLat([p.lng, p.lat]).addTo(map);
      marker.idx = i;
      current.markers.push(marker);
    }
  });
}

function showRegion(region, { animate = true } = {}) {
  activeRegion = region;
  tabsEl.classList.remove("is-searching");
  for (const btn of tabsEl.querySelectorAll("button")) {
    btn.setAttribute("aria-pressed", btn.textContent === region ? "true" : "false");
  }

  clearGeoSelection();
  listEl.innerHTML = "";
  const inRegion = data.places.filter((p) => p.region === region);
  const places = indoorOnly ? inRegion.filter((p) => p.indoor === true) : inRegion;
  if (inRegion.length === 0) listEl.appendChild(note("아직 등록된 곳이 없어요"));
  else if (places.length === 0) listEl.appendChild(note("이 지역엔 실내 장소가 없어요"));
  renderPlaces(places);

  const view = boundsOf(places) || regionView(region);
  if (view) map.fitBounds(view, { padding: 60, maxZoom: 15, duration: animate ? 800 : 0 });
}

// ── 검색 ──
function norm(s) {
  return String(s || "").replace(/\s+/g, "").toLowerCase();
}

function renderSearch({ fit = true } = {}) {
  const q = norm(searchInput.value);
  tabsEl.classList.add("is-searching");
  clearGeoSelection();
  listEl.innerHTML = "";

  // 지도 검색 결과 묶음 (Enter를 누른 같은 검색어일 때만)
  const geoForThis = geo.query === q;
  if (geoForThis && geo.status === "error") {
    listEl.appendChild(note("지도 검색이 잠깐 안 돼요"));
  } else if (geoForThis && geo.results) {
    const title = document.createElement("li");
    title.className = "list-label";
    title.textContent = "지도 검색 결과";
    listEl.appendChild(title);
    if (geo.results.length === 0) listEl.appendChild(note("지도에서도 못 찾았어요"));
    geo.results.forEach((r) => listEl.appendChild(makeGeoCard(r)));
  }

  const matched = data.places.filter((p) => [p.name, p.desc, p.kind].some((v) => norm(v).includes(q)));
  const hits = indoorOnly ? matched.filter((p) => p.indoor === true) : matched;
  if (hits.length === 0) {
    const msg = matched.length > 0 ? "실내 장소 중엔 없어요" : "목록에 없어요 · Enter로 지도에서 찾기";
    if (!(geoForThis && geo.results)) listEl.appendChild(note(msg));
  } else if (geoForThis && geo.results) {
    const title = document.createElement("li");
    title.className = "list-label";
    title.textContent = "목록";
    listEl.appendChild(title);
  }
  renderPlaces(hits, { showRegion: true });

  const view = boundsOf(hits);
  if (fit && view) map.fitBounds(view, { padding: 60, maxZoom: 15 });
}

function clearSearch() {
  searchInput.value = "";
  searchClear.hidden = true;
  geo = { query: "", results: null, status: "idle" };
  setLoading(false);
  showRegion(activeRegion);
}

function setLoading(on) {
  searchSpinner.hidden = !on;
}

async function searchMap() {
  const raw = searchInput.value.trim();
  const q = norm(raw);
  if (!q) return;

  if (geoCache.has(q)) {
    geo = { query: q, results: geoCache.get(q), status: "idle" };
    renderSearch({ fit: false });
    return;
  }

  setLoading(true);
  try {
    const url = `${NOMINATIM}?format=jsonv2&countrycodes=kr&limit=5&accept-language=ko&q=${encodeURIComponent(raw)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(res.status);
    const results = await res.json();
    geoCache.set(q, results);
    if (norm(searchInput.value) === q) geo = { query: q, results, status: "idle" };
  } catch {
    if (norm(searchInput.value) === q) geo = { query: q, results: null, status: "error" };
  } finally {
    setLoading(false);
  }
  if (norm(searchInput.value) === q) renderSearch({ fit: false });
}

searchInput.addEventListener("input", () => {
  searchClear.hidden = searchInput.value === "";
  if (norm(searchInput.value) === "") {
    clearSearch();
    return;
  }
  renderSearch();
});
searchInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.isComposing) {
    e.preventDefault();
    searchMap();
  } else if (e.key === "Escape") {
    clearSearch();
  }
});
indoorToggle.addEventListener("click", () => {
  indoorOnly = !indoorOnly;
  indoorToggle.setAttribute("aria-pressed", indoorOnly ? "true" : "false");
  // 고른 장소가 거른 뒤에도 목록에 남아 있으면 선택·장소 상자를 그대로 유지
  const keep = current.places[current.selected];
  if (searchInput.value) renderSearch();
  else showRegion(activeRegion);
  const idx = keep ? current.places.indexOf(keep) : -1;
  if (idx >= 0) select(idx, { scroll: true });
});

searchClear.addEventListener("click", () => {
  clearSearch();
  searchInput.focus();
});

fetch("data/places.json")
  .then((res) => res.json())
  .then((json) => {
    data = json;
    for (const region of data.regions) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = region;
      btn.addEventListener("click", () => {
        if (searchInput.value) {
          searchInput.value = "";
          searchClear.hidden = true;
          geo = { query: "", results: null, status: "idle" };
        }
        showRegion(region);
      });
      tabsEl.appendChild(btn);
    }
    if (data.regions.length > 0) showRegion(data.regions[0], { animate: false });
  })
  .catch(() => {
    listEl.innerHTML = '<li class="empty">장소 데이터를 불러오지 못했어요. 미리 보기 서버로 열었는지 확인해 주세요.</li>';
  });
