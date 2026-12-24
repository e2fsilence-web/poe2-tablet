// 로그인 없이 카카오 POE2 거래소를 읽어 site/data.json 을 만든다.
import { readFileSync, writeFileSync } from "node:fs";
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
let count = 0;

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
// 최근 3시간에 올라온 매물을 판매자당 하나씩. 너무 적으면 기간을 넓힌다
async function recent(q, n) {
  let s, got;
  for (const since of ["3hours", "1day", null]) {
    s = await search({ ...q, uses: 10, since, collapse: true });
    got = fullOnly(await items(s, n)); got.since = since;
    if (new Set(got.map((r) => r.listing.account?.name)).size >= MIN_SELLERS) break;
  }
  orders.push(got.map((r) => r.listing.price).filter(Boolean));
  return { s, got };
}
const entry = ({ s, got }) => ({ ...P.summarize(got, D.rates), n: s.total ?? s.result.length, id: s.id, at: Date.now(), cr: D.rates.chaos, w: got.since || "any", v: V });
async function price(q, bag, key, cat) {
  let r;
  try { r = await recent(q, 20); bad = 0; } catch (e) {
    // 옵션 하나의 오류로 전체가 멈추지 않게 하되, 연달아 실패하면 중단
    if (e instanceof Blocked || e instanceof TimeUp || ++bad >= 5) throw e;
    console.log(`건너뜀 ${key}: ${e.message}`);
    bag[key] = { ...bag[key], at: Date.now(), v: V }; return;
  }
  r.got.forEach((x) => P.learn(cat, x.item));
  bag[key] = entry(r);
}
// 화폐 거래 게시글은 장난 매물이 많아 딥 환율의 초깃값으로만 쓰고, 카오스는 서판 매물 줄 순서에서 구한다
function tuneRates() {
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
  // 일반 등급 서판 가격은 매번 먼저 갱신
  D.normal ||= {};
  const raw = {};
  for (const t of D.bases) raw[t] = await recent({ type: t, rarity: "normal" }, 30);
  tuneRates();
  for (const t of D.bases) D.normal[t] = entry(raw[t]);
  console.log("환율", JSON.stringify(D.rates)); save();
  const order = [...D.bases].sort((a, b) => (D.learned[a] || 0) - (D.learned[b] || 0));
  const tries = {};
  for (;;) {
    // 가격 없는 옵션 → 목록을 하루 넘게 안 읽은 서판 → 가격이 가장 오래된 옵션
    const todo = [];
    for (const t of order) {
      const cat = (D.cat[t] ||= {}), bag = (D.price[t] ||= {});
      for (const [h, o] of Object.entries(cat))
        todo.push({ at: bag[h]?.at || 0, w: bag[h]?.v === V ? 1 : 0, q: { type: t, hash: h, neg: o.neg }, bag, key: h, cat });
    }
    const fresh = START - 3600e3;
    const due = todo.filter((x) => x.w === 0 || x.at < fresh).sort((a, b) => a.w - b.w || a.at - b.at);
    if (due[0]?.w === 0) { await price(due[0].q, due[0].bag, due[0].key, due[0].cat); save(); continue; }
    const nl = order.find((t) => !tries[t] && (D.learned[t] || 0) < START - DAY);
    if (nl) {
      tries[nl] = 1;
      for (const [sort, n] of [[{ price: "asc" }, 40], [{ price: "desc" }, 60], [{ indexed: "desc" }, 60]])
        for (const r of await items(await search({ type: nl }, sort), n)) P.learn(D.cat[nl], r.item);
      D.learned[nl] = Date.now(); save();
      console.log(`${nl}: 옵션 ${Object.keys(D.cat[nl]).length}개`);
      continue;
    }
    if (!due.length) break;
    await price(due[0].q, due[0].bag, due[0].key, due[0].cat); save();
  }
}
const START = Date.now();
let fail = "";
try { await main(); } catch (e) { if (!(e instanceof TimeUp)) fail = e.message; }
D.updated = fail && !count ? D.updated : Date.now(); D.error = fail; save();
console.log(`잔여 횟수 확인: 10회 이상 ${uses.ok}, 미만 제외 ${uses.low}, 못 읽음 ${uses.unknown}`);
console.log(`검색 ${count}회. ${fail || "정상 종료"}`);
if (fail) console.log(`::error::${fail}`);
