const regionsEl = document.getElementById("regions");
const cardsEl = document.getElementById("cards");
const statusEl = document.getElementById("status");

let data = { regions: [], places: [] };

function showRegion(region) {
  for (const btn of regionsEl.querySelectorAll("button")) {
    btn.setAttribute("aria-pressed", btn.textContent === region ? "true" : "false");
  }

  const places = data.places.filter((p) => p.region === region);
  cardsEl.innerHTML = "";

  if (places.length === 0) {
    statusEl.textContent = "";
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = `${region}의 갈 만한 곳은 아직 준비 중이에요.`;
    cardsEl.appendChild(li);
    return;
  }

  statusEl.textContent = `${region} · ${places.length}곳`;
  for (const p of places) {
    const li = document.createElement("li");
    li.className = "card";

    const kind = document.createElement("span");
    kind.className = "kind";
    kind.textContent = p.kind;

    const name = document.createElement("h2");
    name.textContent = p.name;

    const desc = document.createElement("p");
    desc.textContent = p.desc;

    li.append(kind, name, desc);

    if (p.source) {
      const link = document.createElement("a");
      link.href = p.source;
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = "출처 보기";
      li.appendChild(link);
    }

    cardsEl.appendChild(li);
  }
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
      regionsEl.appendChild(btn);
    }
    if (data.regions.length > 0) showRegion(data.regions[0]);
  })
  .catch(() => {
    statusEl.textContent = "장소 데이터를 불러오지 못했어요. 미리 보기 서버로 열었는지 확인해 주세요.";
  });
