const STYLE = "https://tiles.openfreemap.org/styles/liberty";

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
const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();

const map = new maplibregl.Map({
  container: "map",
  style: STYLE,
  bounds: REGION_BOUNDS["서울"],
});
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

// ── 미니맵: 좌상단, 고른 곳의 지역 전체 + 큰 지도 보는 범위 상자 + 점 ──
const miniEl = document.createElement("div");
miniEl.className = "minimap is-hidden";
miniEl.title = "지역 전체 보기";
map.getContainer().appendChild(miniEl);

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

let data = { regions: [], places: [] };
let current = { region: null, places: [], markers: [], cards: [], selected: -1 };

function hasCoord(p) {
  return typeof p.lat === "number" && typeof p.lng === "number";
}

function regionView(region, places) {
  const withCoord = places.filter(hasCoord);
  if (withCoord.length === 0) return REGION_BOUNDS[region] || null;
  const b = new maplibregl.LngLatBounds();
  withCoord.forEach((p) => b.extend([p.lng, p.lat]));
  return b;
}

function updateMini() {
  const p = current.places[current.selected];
  const show = Boolean(p && hasCoord(p));
  miniEl.classList.toggle("is-hidden", !show);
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

function select(i, { scroll = false } = {}) {
  current.selected = i;
  current.cards.forEach((c, j) => c.classList.toggle("is-selected", j === i));
  current.markers.forEach((m) => m.getElement().classList.toggle("is-selected", m.idx === i));
  if (i < 0) {
    updateMini();
    return;
  }

  const p = current.places[i];
  if (hasCoord(p)) {
    const area = REGION_BOUNDS[p.region] || regionView(p.region, current.places);
    if (area) mini.fitBounds(area, { padding: 8, duration: 0 });
    map.flyTo({ center: [p.lng, p.lat], zoom: 15, duration: 1200 });
  }
  if (scroll) current.cards[i].scrollIntoView({ behavior: "smooth", block: "nearest" });
  updateMini();
}

// 미니맵을 누르면 그 지역 전체 보기
miniEl.addEventListener("click", () => {
  const view = regionView(current.region, current.places);
  select(-1);
  if (view) map.fitBounds(view, { padding: 60, maxZoom: 15 });
});

function makeCard(p, i) {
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
  sub.textContent = `${p.kind} · ${p.desc}`;

  body.append(top, sub);
  li.append(num, body);
  li.addEventListener("click", () => select(i));
  li.addEventListener("keydown", (e) => {
    if (e.key === "Enter") select(i);
  });
  return li;
}

function showRegion(region, { animate = true } = {}) {
  for (const btn of tabsEl.querySelectorAll("button")) {
    btn.setAttribute("aria-pressed", btn.textContent === region ? "true" : "false");
  }

  current.markers.forEach((m) => m.remove());
  const places = data.places.filter((p) => p.region === region);
  current = { region, places, markers: [], cards: [], selected: -1 };
  listEl.innerHTML = "";
  updateMini();

  if (places.length === 0) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "아직 등록된 곳이 없어요";
    listEl.appendChild(li);
  }

  places.forEach((p, i) => {
    const card = makeCard(p, i);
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

  const view = regionView(region, places);
  if (view) map.fitBounds(view, { padding: 60, maxZoom: 15, duration: animate ? 800 : 0 });
}

fetch("data/places.json")
  .then((res) => res.json())
  .then((json) => {
    data = json;
    for (const region of data.regions) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = region;
      btn.addEventListener("click", () => showRegion(region));
      tabsEl.appendChild(btn);
    }
    if (data.regions.length > 0) showRegion(data.regions[0], { animate: false });
  })
  .catch(() => {
    listEl.innerHTML = '<li class="empty">장소 데이터를 불러오지 못했어요. 미리 보기 서버로 열었는지 확인해 주세요.</li>';
  });
