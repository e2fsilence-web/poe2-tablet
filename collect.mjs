// 로그인 없이 카카오 POE2 거래소를 읽어 site/data.json 을 만든다.
import { readFileSync, writeFileSync } from "node:fs";
import "./lib/core.cjs";
const P = globalThis.PTM;
const HOST = process.env.TRADE_HOST || "https://poe.kakaogames.com";
const FILE = process.env.OUT || new URL("./site/data.json", import.meta.url).pathname;
const END = Date.now() + (Number(process.env.MINUTES) || 12) * 60e3;
const DETAIL_TOP = 5; // 서판마다 비싼 옵션 몇 개까지 수치별 시세를 수집할지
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
async function price(q, bag, key, cat) {
  let s, got;
  try { s = await search(q); got = await items(s, 10); bad = 0; } catch (e) {
    // 옵션 하나의 오류로 전체가 멈추지 않게 하되, 연달아 실패하면 중단
    if (e instanceof Blocked || e instanceof TimeUp || ++bad >= 5) throw e;
    console.log(`건너뜀 ${key}: ${e.message}`);
    bag[key] = { ...bag[key], at: Date.now() }; return;
  }
  if (cat) got.forEach((r) => P.learn(cat, r.item));
  const old = bag[key];
  bag[key] = { ...P.summarize(got, D.rates), n: s.total ?? s.result.length, id: s.id, at: Date.now(), prev: old?.med ?? null };
}

async function main() {
  const leagues = (await call("data/leagues")).result.filter((l) => !l.realm || l.realm === "poe2");
  const id = P.pickLeague(leagues);
  if (D.league !== id) D = { league: id, cat: {}, price: {}, rates: {}, learned: {} }; // 새 시즌이면 처음부터
  D.leagueText = leagues.find((l) => l.id === id).text;
  Object.assign(D, P.tabletsFrom((await call("data/items")).result));
  if (!D.bases.length) throw new Error("서판 목록을 찾지 못했습니다");

  for (const c of ["divine", "chaos"]) {
    const v = P.rateFrom(await call("exchange/poe2/" + encodeURIComponent(id),
      { query: { status: { option: "online" }, have: ["exalted"], want: [c] }, sort: { have: "asc" }, engine: "new" }, "exchange"));
    if (v) D.rates[c] = v;
  }
  const order = [...D.bases].sort((a, b) => (D.learned[a] || 0) - (D.learned[b] || 0) || (b === "의식 서판") - (a === "의식 서판"));
  const tries = {};
  for (;;) {
    // 오래된 것부터: 목록을 모르는 서판 → 가격이 가장 오래된 옵션 → 비싼 옵션의 수치별
    const todo = [];
    for (const t of order) {
      const cat = (D.cat[t] ||= {}), bag = (D.price[t] ||= {});
      const top = new Set(Object.keys(cat).filter((h) => bag[h]?.med && P.steps(cat[h]).length).sort((a, b) => bag[b].med - bag[a].med).slice(0, DETAIL_TOP));
      for (const [h, o] of Object.entries(cat)) {
        todo.push({ at: bag[h]?.at || 0, w: bag[h] ? 1 : 0, q: { type: t, hash: h, neg: o.neg, uses: 10 }, bag, key: h, cat });
        if (top.has(h)) for (const thr of P.steps(o))
          todo.push({ at: bag[h + "@" + thr]?.at || 0, w: 1, q: { type: t, hash: h, neg: o.neg, uses: 10, thr }, bag, key: h + "@" + thr, cat });
      }
    }
    const U = (D.price["*"] ||= {});
    for (const u of D.uniques) todo.push({ at: U[u.name + "|" + u.type]?.at || 0, w: 1, q: u, bag: U, key: u.name + "|" + u.type });
    const fresh = START - 3600e3;
    const due = todo.filter((x) => x.at < fresh).sort((a, b) => a.w - b.w || a.at - b.at);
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
console.log(`검색 ${count}회. ${fail || "정상 종료"}`);
if (fail) console.log(`::error::${fail}`);
