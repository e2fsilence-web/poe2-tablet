// 로그인 없이 카카오 POE2 거래소를 읽어 site/data.json 을 만든다.
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import "./lib/core.cjs";
const P = globalThis.PTM;
const HOST = process.env.TRADE_HOST || "https://poe.kakaogames.com";
const FILE = process.env.OUT || new URL("./site/data.json", import.meta.url).pathname;
const END = Date.now() + (Number(process.env.MINUTES) || 12) * 60e3;
const DAY = 24 * 3600e3;

class Blocked extends Error {}
class TimeUp extends Error {}
let D = {}; try { D = JSON.parse(readFileSync(FILE, "utf8")); } catch {}
const lim = new P.Limiter();
let count = 0, reads = 0;
const HOT_EVERY = 25 * 60e3; // 비싼 옵션과 일반 서판 갱신 간격
const MAX_READS = 165; // 한 번 실행에서 매물을 읽는 횟수. 거래소의 6시간 1000회 한도를 시간당으로 나눈 값

async function call(path, body, kind) {
  for (let i = 0; i < 4; i++) {
    if (kind) {
      const w = lim.wait(kind);
      if (Date.now() + w > END) throw new TimeUp();
      await P.sleep(w); lim.hit(kind);
    }
    const r = await fetch(HOST + "/api/trade2/" + path, {
      method: body ? "POST" : "GET", redirect: "manual", signal: AbortSignal.timeout(30e3),
      headers: { Accept: "application/json", "User-Agent": "poe2-tablet-site/1.0 (personal price table)", ...(body && { "Content-Type": "application/json" }) },
      body: body && JSON.stringify(body),
    });
    if (kind) lim.sync(kind, r.headers, r.status);
    if (r.status === 429 && kind) continue;
    if (r.status >= 500) { await P.sleep(5000); continue; }
    // 막히면 우회하지 않고 멈춘다
    if (r.status >= 300 && r.status < 400) console.log("이동 요청:", (r.headers.get("location") || "").split("?")[0]);
    if (r.status === 401 || r.status === 403 || (r.status >= 300 && r.status < 400)) throw new Blocked(`거래소가 이 서버의 조회를 거절했습니다 (${r.status}, ${path.split("/")[0]})`);
    const t = await r.text(); let j;
    try { j = JSON.parse(t); } catch { throw new Blocked(`거래소가 시세 대신 다른 화면을 보냈습니다 (${r.status})`); }
    if (j.error) throw new Error(`거래소 오류: ${j.error.message} (${r.status})`);
    if (kind === "search") count++;
    if (kind === "fetch") reads++;
    return j;
  }
  throw new Error("거래소가 계속 응답하지 않습니다");
}
const search = (o, sort) => call("search/poe2/" + encodeURIComponent(D.league), P.query(o, sort), "search");
async function items(s, n) {
  const out = [];
  for (let i = 0; i < Math.min(n, s.result.length); i += 10)
    out.push(...(await call(`fetch/${s.result.slice(i, Math.min(i + 10, n)).join(",")}?query=${s.id}&realm=poe2`, null, "fetch")).result.filter((x) => x?.item));
  return out;
}
const save = () => writeFileSync(FILE, JSON.stringify(D));

let bad = 0;
const uses = { ok: 0, low: 0, unknown: 0 };
// 잔여 10회 미만 매물은 거래소 필터를 통과했더라도 버린다
function fullOnly(list) {
  return list.filter((r) => {
    const n = P.usesLeft(r.item);
    if (n == null) { if (!uses.unknown++) console.log("잔여 횟수 못 읽음:", JSON.stringify(r.item).slice(0, 1500)); return false; }
    if (n < 10) { uses.low++; return false; }
    uses.ok++; return true;
  });
}
const V = 2; // 시세 계산 방식이 바뀌면 올린다. 예전 방식 값은 다시 수집
const MIN_SELLERS = 5;
const orders = []; // 환율 역산용: 가격순 매물 가격들
// 하루 안에 올라온 매물을 판매자당 하나씩. 너무 적으면 기간 제한을 푼다 (3시간·하루·전체의 최저가대는 같은 것을 확인함)
async function recent(q, n) {
  let s, got;
  for (const since of ["1day", null]) {
    s = await search({ ...q, uses: 10, since, collapse: true });
    // 바알 오브처럼 환율을 모르는 화폐로 올린 매물이 앞줄을 차지하면 더 읽어서 n명을 채운다
    got = [];
    for (let i = 0; i < s.result.length && i < 50 && got.filter((r) => P.toEx(r.listing.price, D.rates)).length < n; i += 10)
      got.push(...fullOnly(await items({ ...s, result: s.result.slice(i, i + 10) }, 10)));
    got.since = since;
    if (new Set(got.map((r) => r.listing.account?.name)).size >= MIN_SELLERS) break;
  }
  orders.push(got.map((r) => r.listing.price).filter(Boolean));
  return { s, got };
}
// 매물은 많은데 가격을 읽은 판매자가 몇 명뿐이면 계산이 잘못된 것이므로 이전 값을 지킨다
const keepOr = (e, old) => (e.sample < MIN_SELLERS && e.n >= 20 && old?.sample >= MIN_SELLERS ? (console.log("표본 부족, 이전 값 유지", e.sample, "/", e.n), old) : e);
const entry = ({ s, got }) => ({ ...P.summarize(got, D.rates), n: s.total ?? s.result.length, id: s.id, at: Date.now(), cr: D.rates.chaos, w: got.since || "any", v: V });
// 싼 매물이 막 다 팔린 순간에 찍으면 값이 튄다. 최근 세 번(3시간 안)의 가운데 값을 시세로 쓴다
function steady(e, old) {
  if (e === old || !e.med) return e;
  const h = [...(old?.h || []), [e.at, e.med]].filter(([at]) => e.at - at < 3 * 3600e3).slice(-3);
  const med = h.length < 3 ? e.med : P.median(h.map((x) => x[1]));
  return { ...e, h, med, min: Math.min(e.min, med) };
}
async function price(q, bag, key, cat) {
  let x;
  try { x = await recent(q, 20); bad = 0; } catch (e) {
    // 옵션 하나의 오류로 전체가 멈추지 않게 하되, 연달아 실패하면 중단
    if (e instanceof Blocked || e instanceof TimeUp || ++bad >= 5) throw e;
    console.log(`건너뜀 ${key}: ${e.message}`); return;
  }
  x.got.forEach((l) => P.learn(cat, l.item));
  bag[key] = steady(keepOr(entry(x), bag[key]), bag[key]);
}

// 서판 한 종류를 싼 매물부터 한 장씩 훑으며 매물에 붙은 모든 옵션의 가격을 한꺼번에 모은다.
// 판매자가 충분히 모인 옵션은 다음 검색에서 빼므로, 뒤로 갈수록 비싼 옵션만 남는다.
const NEED = 12; // 비싼 옵션은 판매자 12명, 일반 서판보다 싼 옵션은 6명이면 충분하다
async function sweep(t, since, only) {
  const cat = D.cat[t], seen = new Map(), ids = new Set(), sellers = (h) => new Set((seen.get(h) || []).map((r) => r.listing.account?.name)).size;
  const base = D.normal[t]?.med || 0, enough = (h) => {
    const n = sellers(h); if (n >= NEED) return true;
    return n >= 6 && P.summarize(seen.get(h), D.rates).med < base;
  };
  let left = only || Object.keys(cat), min = 0, first = !only, rounds = 0;
  while (left.length && rounds < 15) {
    rounds++;
    // 거래소는 한 번에 거는 옵션 수를 제한한다. 많이 남았으면 옵션 조건 없이 다음 가격대를 본다
    const s = await search({ type: t, uses: 10, since, any: first || left.length > 20 ? null : left, min }, null);
    const fresh = s.result.filter((x) => !ids.has(x)); fresh.forEach((x) => ids.add(x));
    const got = fullOnly(await items({ ...s, result: fresh }, 100));
    const known = new Set(left);
    for (const x of got) {
      P.learn(cat, x.item);
      for (const m of P.parseMods(x.item)) {
        if (first) known.add(m.hash);
        if (known.has(m.hash)) seen.has(m.hash) ? seen.get(m.hash).push(x) : seen.set(m.hash, [x]);
      }
    }
    if (process.env.VERBOSE) console.log(`  ${t} ${since} ${rounds}회 ${min}엑부터 남은 옵션 ${left.length} 매물 ${s.total}/${got.length}`);
    left = [...known].filter((h) => !enough(h));
    if (s.total <= s.result.length) break; // 끝까지 다 봤다
    const top = Math.max(0, ...got.map((x) => P.toEx(x.listing.price, D.rates) || 0));
    min = Math.max(top, min * 1.03); first = false; min = Math.round(min * 100) / 100;
  }
  return { seen, sellers };
}
async function fillLinks(t) {
  for (const h of Object.keys(D.price[t] || {})) if (!D.price[t][h].id) D.price[t][h].id = (await search({ type: t, hash: h, uses: 10, since: "1day", collapse: true })).id;
}
async function priceAll(t) {
  const cat = D.cat[t], bag = (D.price[t] ||= {});
  const put = (h, list, w) => {
    const by = new Set(), pick = [];
    for (const x of list) { const who = x.listing.account?.name; if (by.has(who)) continue; by.add(who); pick.push(x); if (pick.length >= 20) break; }
    bag[h] = steady({ ...P.summarize(pick, D.rates), id: bag[h]?.id, at: Date.now(), cr: D.rates.chaos, w, v: V }, bag[h]);
  };
  const a = await sweep(t, "1day");
  const rare = [];
  for (const h of Object.keys(cat)) a.sellers(h) >= MIN_SELLERS ? put(h, a.seen.get(h), "1day") : rare.push(h);
  if (rare.length) { // 하루 안에 매물이 거의 없는 옵션만 기간 제한 없이 본다
    const b = await sweep(t, null, rare);
    for (const h of rare) { const l = b.seen.get(h) || a.seen.get(h); if (l) put(h, l, "any"); else if (!bag[h] || bag[h].v !== V || Date.now() - bag[h].at > DAY) bag[h] = { med: null, min: null, sample: 0, at: Date.now(), cr: D.rates.chaos, w: "any", v: V, id: bag[h]?.id }; }
  }
}
// 화폐 거래 게시글은 장난 매물이 많아 딥 환율의 초깃값으로만 쓰고, 카오스는 서판 매물 줄 순서에서 구한다
function tuneRates() {
  D.rates = { divine: D.rates.divine, chaos: D.rates.chaos }; // 다른 화폐로 올린 매물은 환산하지 않고 건너뛴다
  for (let i = 0; i < 2; i++) for (const c of ["chaos", "divine"]) { const k = P.rateFromOrder(orders, c, { ...D.rates, [c]: undefined }); if (k) D.rates[c] = Math.round(k * 10) / 10; }
}

async function main() {
  const leagues = (await call("data/leagues")).result.filter((l) => !l.realm || l.realm === "poe2");
  const id = P.pickLeague(leagues);
  if (D.league !== id) D = { league: id, cat: {}, price: {}, rates: {}, learned: {} }; // 새 시즌이면 처음부터
  D.leagueText = leagues.find((l) => l.id === id).text;
  D.bases = P.tabletsFrom((await call("data/items")).result).bases;
  if (!D.bases.length) throw new Error("서판 목록을 찾지 못했습니다");

  for (const c of ["divine", ...(D.rates.chaos ? [] : ["chaos"])]) {
    const v = P.rateFrom(await call("exchange/poe2/" + encodeURIComponent(id),
      { query: { status: { option: "online" }, have: ["exalted"], want: [c] }, sort: { have: "asc" }, engine: "new" }, "exchange"));
    if (v) D.rates[c] = v;
  }
  // 안 쓰는 예전 항목(고유 서판, 수치별) 정리
  delete D.uniques; delete D.price["*"];
  for (const b of Object.values(D.price)) for (const k in b) if (k.includes("@")) delete b[k];
  D.normal ||= {}; D.swept ||= {};
  for (;;) {
    if (Date.now() - (D.hotAt || 0) > HOT_EVERY) { await hot(); continue; }
    // 남는 여유로 싼 옵션까지 한 종류씩 훑는다. 값이 오른 옵션은 여기서 발견돼 다음부터 자주 갱신된다
    const t = [...D.bases].sort((x, y) => (D.swept[x] || 0) - (D.swept[y] || 0))[0];
    if (reads < MAX_READS - 85 && Date.now() - (D.swept[t] || 0) > 2 * 3600e3) {
      try { await cold(t); } catch (e) { // 싼 옵션 훑기가 실패해도 비싼 옵션 갱신은 계속한다
        if (e instanceof Blocked || e instanceof TimeUp) throw e;
        console.log(`${t} 훑기 건너뜀: ${e.message}`); D.swept[t] = Date.now();
      }
      continue;
    }
    const wait = D.hotAt + HOT_EVERY - Date.now() + 1000;
    if (Date.now() + wait + 11 * 60e3 > END) break; // 다음 바퀴를 끝낼 시간이 없으면 마친다
    await P.sleep(wait);
  }
}
const chaos = (x) => x.med / (x.cr || D.rates.chaos);
function hotKeys(t) {
  const bag = D.price[t] || {}, n = D.normal[t];
  const line = Math.max(3, n?.sample >= 3 ? chaos(n) * 1.2 : 0) * 0.85;
  return Object.keys(D.cat[t] || {}).filter((h) => bag[h]?.med && chaos(bag[h]) >= line).sort((a, b) => chaos(bag[b]) - chaos(bag[a])).slice(0, 12);
}
async function hot() {
  const t0 = Date.now(), c0 = count, r0 = reads, raw = {};
  for (const t of D.bases) raw[t] = await recent({ type: t, rarity: "normal" }, 20);
  tuneRates();
  for (const t of D.bases) D.normal[t] = steady(keepOr(entry(raw[t]), D.normal[t]), D.normal[t]);
  let n = 0;
  for (const t of D.bases) for (const h of hotKeys(t)) { await price({ type: t, hash: h, neg: D.cat[t][h].neg }, D.price[t], h, D.cat[t]); n++; }
  D.hotAt = t0; publish();
  console.log(`비싼 옵션 ${n}개와 일반 8종: ${Math.round((Date.now() - t0) / 1000)}초, 검색 ${count - c0}회, 읽기 ${reads - r0}회. 환율 ${JSON.stringify(D.rates)}`);
}
async function cold(t) {
  const t0 = Date.now(), c0 = count, r0 = reads, cat = (D.cat[t] ||= {});
  if (Date.now() - (D.learned[t] || 0) > DAY) { // 새 옵션이 있는지 하루 한 번 비싼 매물·최신 매물도 확인
    for (const sort of [{ price: "desc" }, { indexed: "desc" }]) for (const r of await items(await search({ type: t }, sort), 50)) P.learn(cat, r.item);
    D.learned[t] = Date.now();
  }
  await priceAll(t); await fillLinks(t);
  D.swept[t] = Date.now(); publish();
  console.log(`${t} 전체 훑기: ${Math.round((Date.now() - t0) / 1000)}초, 검색 ${count - c0}회, 읽기 ${reads - r0}회`);
}
// 저장하고 바로 GitHub에 올린다. 사이트는 이 파일을 직접 읽으므로 다시 배포할 필요가 없다
function publish() {
  D.updated = Date.now(); D.error = ""; save();
  if (!process.env.PUBLISH) return;
  const git = (...a) => execFileSync("git", a, { stdio: "pipe" }), body = readFileSync(FILE);
  for (let i = 0; i < 3; i++) try {
    git("fetch", "origin", "main"); git("reset", "--hard", "origin/main"); writeFileSync(FILE, body);
    git("add", FILE); git("commit", "-m", "시세 갱신"); git("push", "origin", "HEAD:main"); return;
  } catch (e) { console.log("올리기 재시도", String(e.stderr || e.message).slice(0, 200)); }
}
const START = Date.now();
let fail = "";
try { await main(); } catch (e) { if (!(e instanceof TimeUp)) fail = e.message; }
D.error = fail; save();
console.log(`잔여 횟수 확인: 10회 이상 ${uses.ok}, 미만 제외 ${uses.low}, 못 읽음 ${uses.unknown}`);
if (process.env.VERBOSE) console.log("한도", JSON.stringify(Object.fromEntries(Object.entries(lim.s).map(([k, v]) => [k, v.rules]))));
console.log(`검색 ${count}회, 읽기 ${reads}회. ${fail || "정상 종료"}`);
if (fail) console.log(`::error::${fail}`);
