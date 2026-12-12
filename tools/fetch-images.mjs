// 장소마다 위키백과·위키미디어 공용의 「그 장소 하면 떠오르는」 사진을 찾아
// data/places.json 각 항목에 image:{src,width,height,page,author,license} 를 넣는다.
// 실행: node tools/fetch-images.mjs   (앱 실행 중에는 부르지 않는다 — 데이터 만들 때 한 번)
//
// 1) FILES 에 고른 파일이 있으면 그것을 쓴다(대표 사진이 간판·밤·흐림·사람 위주라 직접 고른 곳).
// 2) 없으면 한국어 위키백과 문서(TITLES 로 제목 바꿈)의 대표 사진(pageimages)을 쓴다.
// 3) 공용(commons)에서 저작자·라이선스를 읽고, 자유 라이선스가 아니면 버린다.
// 4) SKIP 은 맞는 자유 사진을 못 찾은 곳 — image 를 넣지 않는다.

import { readFile, writeFile } from "node:fs/promises";

const DATA = new URL("../data/places.json", import.meta.url);
const UA = "WeekendPlacesWorkshop/1.0 (https://github.com/DoyoSaee; workshop practice)";
const THUMB = 640;

// 위키백과 문서 제목이 장소 이름과 다른 곳
const TITLES = {
  "남산 N서울타워": "N서울타워",
  "안목해변 커피거리": "안목해변",
  "송도해수욕장": "송도해수욕장 (부산)",
  "소금강": "명주 청학동 소금강",
  "자라섬": "자라섬",
  "대포동 해안 주상절리": "제주 중문·대포 해안 주상절리대",
  "성읍민속마을": "제주 성읍마을",
};

// 대표 사진 대신 직접 고른 파일 (이유)
const FILES = {
  서울숲: "20250513 서울숲 산책로 1.jpg", // 대표 사진이 「서울숲」 글자 조형물(간판)
  광안리해수욕장: "Gwangalli Beach.jpg", // 대표 사진이 공용에 없는 파일
  국제시장: "Gukje Market in Busan.jpg", // 대표 사진이 사람 얼굴 위주
  국립해양박물관: "Aquarium exhibit at the National Maritime Museum of Korea, Busan.jpg", // 문서에 사진 없음(안내판뿐)
  "정동심곡 바다부채길": "투구바위(AMJ).jpg", // 대표 사진이 워터마크 있는 바위 근접
  강릉대도호부관아: "강릉 임영관 삼문 01.jpg", // 대표 사진이 밤이라 거의 검정
  한국민속촌: "HousesKoreanFolkVillage.jpg", // 대표 사진이 줄타기 구경 군중
  서울대공원: "2014년 8월 31일 경기도 과천시 서울대공원 저수지.jpg", // 대표 사진이 동물원 간판
  광명동굴: "20230902 Gwangmyeong Cave 004.jpg", // 대표 사진이 입구와 사람들
  두물머리: "두물머리 (4).JPG", // 문서에 대표 사진 없음 → 느티나무와 강
  우도: "Udo, Jeju Province, South Korea 15.jpg", // 대표 사진이 위성사진 → 우도봉 항공사진
  동문시장: "Dongmun Market 01.JPG", // 문서(동문재래시장) 대표 사진이 입구 간판 위주 → 귤 가게 골목
};

// 맞는 자유 사진을 못 찾은 곳
const SKIP = new Set(["서순라길", "하슬라아트월드", "안성팜랜드"]);

const FREE = /^(CC BY(-SA)? [\d.]+( [a-z]{2})?|CC0( 1\.0)?|Public domain|PD.*|KOGL Type 1|Attribution)$/i;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(host, params) {
  const url = `https://${host}/w/api.php?` + new URLSearchParams({ format: "json", ...params });
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(url, { headers: { "User-Agent": UA } });
    if (res.status === 429) {
      await sleep((Number(res.headers.get("retry-after")) || 30) * 1000 + 2000);
      continue;
    }
    if (!res.ok) throw new Error(`${host} ${res.status}`);
    const json = await res.json();
    await sleep(1000); // 요청 사이 1초
    return json;
  }
  throw new Error(`${host} 429 계속`);
}

function cleanAuthor(html) {
  let s = String(html || "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/\((talk|토론)[^)]*\)?/gi, "")
    .replace(/\(\s*https?:[^)]*\)?/gi, "")
    .replace(/\s+This (photo|image|file)\b.*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (/^(unknown author)+$/i.test(s.replace(/\s/g, "")) || /^unknown/i.test(s)) s = "작자 미상";
  if (s.length > 40) s = s.slice(0, 40).trim() + "…";
  return s;
}

async function pageImage(title) {
  const r = await api("ko.wikipedia.org", { action: "query", prop: "pageimages", piprop: "name", titles: title, redirects: "1" });
  const page = Object.values(r.query.pages)[0];
  return page.pageimage || null;
}

async function commonsInfo(file) {
  const r = await api("commons.wikimedia.org", {
    action: "query",
    prop: "imageinfo",
    iiprop: "url|size|extmetadata",
    iiurlwidth: String(THUMB),
    titles: "File:" + file,
  });
  const page = Object.values(r.query.pages)[0];
  if (!page.imageinfo) return { error: "공용에 없음(로컬·비자유일 수 있음)" };
  const ii = page.imageinfo[0];
  const meta = ii.extmetadata || {};
  const v = (k) => (meta[k] && meta[k].value) || "";
  const license = v("LicenseShortName").trim();
  if (v("NonFree") || !FREE.test(license)) return { error: `자유 라이선스 아님: ${license || "없음"}` };
  return {
    image: {
      src: (ii.thumburl || ii.url).split("?")[0], // utm 꼬리표 떼기
      width: ii.thumbwidth || ii.width,
      height: ii.thumbheight || ii.height,
      page: ii.descriptionurl,
      author: cleanAuthor(v("Artist")) || "작자 미상",
      license,
    },
  };
}

function format(data) {
  const line = (o) => "    " + JSON.stringify(o, null, 0).replace(/^\{"/, '{ "').replace(/\}$/, " }").replace(/,"/g, ', "').replace(/":/g, '": ');
  return [
    "{",
    `  "regions": ${JSON.stringify(data.regions).replace(/","/g, '", "')},`,
    '  "places": [',
    data.places.map(line).join(",\n"),
    "  ]",
    "}",
    "",
  ].join("\n");
}

const data = JSON.parse(await readFile(DATA, "utf8"));
const report = { ok: [], skipped: [] };

for (const p of data.places) {
  delete p.image;
  if (SKIP.has(p.name)) {
    report.skipped.push(`${p.name}: 맞는 자유 사진 없음`);
    continue;
  }
  const file = FILES[p.name] || (await pageImage(TITLES[p.name] || p.name));
  if (!file) {
    report.skipped.push(`${p.name}: 위키백과 대표 사진 없음`);
    continue;
  }
  const info = await commonsInfo(file.replace(/_/g, " "));
  if (info.error) {
    report.skipped.push(`${p.name}: ${info.error} (${file})`);
    continue;
  }
  p.image = info.image;
  report.ok.push(`${p.name}: ${info.image.license} · ${info.image.author}`);
}

await writeFile(DATA, format(data));
console.log(`사진 넣음 ${report.ok.length}곳`);
report.ok.forEach((s) => console.log("  ✓ " + s));
console.log(`못 넣음 ${report.skipped.length}곳`);
report.skipped.forEach((s) => console.log("  - " + s));
