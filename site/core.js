// 화면과 무관한 계산·통신 로직
(function (g) {
  "use strict";
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // [Ritual|의식] 같은 거래소 표기를 사람이 읽는 글자로
  const clean = (s) => String(s || "")
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, "$2").replace(/\[([^\]]+)\]/g, "$1")
    .replace(/\s*\n\s*/g, " / ").trim();

  const median = (a) => {
    if (!a.length) return null;
    const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };

  const pickLeague = (list, saved) => {
    if (saved && list.some((l) => l.id === saved)) return saved;
    const main = list.find((l) => !/^(HC |Hardcore|Standard|Ruthless|Solo)/i.test(l.id));
    return (main || list[0] || {}).id;
  };

  const tabletsFrom = (items) => {
    const bases = [], uniques = [], seen = new Set();
    for (const grp of items) for (const e of grp.entries || []) {
      if (!e.type || !/서판$/.test(e.type)) continue;
      if (e.flags && e.flags.unique) uniques.push({ name: e.name, type: e.type, disc: e.disc });
      else if (!seen.has(e.type)) { seen.add(e.type); bases.push(e.type); }
    }
    return { bases, uniques };
  };

  // "stat.explicit.stat_1", "stat_1" 처럼 제각각인 옵션 번호를 검색용 형식으로 통일
  const norm = (h) => { h = String(h).replace(/^stat\./, ""); return h.includes(".") ? h : "explicit." + h; };

  // 매물 하나에서 옵션들을 뽑는다. 신·구 응답 형식을 모두 처리.
  function parseMods(item) {
    const out = [], list = item.explicitMods || [], ext = item.extended || {};
    const hashes = (ext.hashes && ext.hashes.explicit) || [], metas = (ext.mods && ext.mods.explicit) || [];
    list.forEach((m, i) => {
      let raw, hash, tier, mags = [];
      if (typeof m === "string") {
        raw = m;
        const h = hashes[i]; if (!h) return;
        hash = h[0];
        for (const k of h[1] || []) {
          const mm = metas[k]; if (!mm) continue;
          tier = tier || mm.tier;
          mags.push(...(mm.magnitudes || []).filter((x) => !x.hash || norm(x.hash) === norm(hash)));
        }
      } else {
        raw = m.description; hash = m.hash;
        for (const mm of m.mods || []) {
          tier = tier || mm.tier;
          mags.push(...(mm.magnitudes || []).filter((x) => !x.hash || norm(x.hash) === norm(hash)));
        }
      }
      if (!hash) return;
      hash = norm(hash);
      const text = clean(raw);
      const nums = mags.flatMap((x) => [parseFloat(x.min), parseFloat(x.max)]).filter(Number.isFinite);
      const ranged = nums.length > 0;
      const lo = ranged ? Math.min(...nums) : null, hi = ranged ? Math.max(...nums) : null;
      const neg = ranged && hi < 0;
      out.push({
        hash, kind: /^P/i.test(tier || "") ? "접두" : /^S/i.test(tier || "") ? "접미" : "",
        text: ranged && lo !== hi ? text.replace(/[+-]?\d+(\.\d+)?/, "#") : text,
        min: ranged ? (neg ? -hi : lo) : null, max: ranged ? (neg ? -lo : hi) : null, neg,
      });
    });
    return out;
  }

  function learn(cat, item) {
    let added = 0;
    for (const m of parseMods(item)) {
      const o = cat[m.hash];
      if (!o) { cat[m.hash] = { ...m, seen: 1 }; added++; continue; }
      o.seen++;
      o.kind = o.kind || m.kind;
      if (m.min != null) {
        o.min = o.min == null ? m.min : Math.min(o.min, m.min);
        o.max = o.max == null ? m.max : Math.max(o.max, m.max);
        if (o.min !== o.max && !o.text.includes("#")) o.text = m.text.includes("#") ? m.text : o.text.replace(/\d+(\.\d+)?/, "#");
      }
    }
    return added;
  }

  // 매물에 적힌 잔여 사용 횟수. 못 읽으면 null
  const usesLeft = (item) => {
    const t = clean(JSON.stringify([item.implicitMods, item.properties, item.additionalProperties, item.requirements, item.notableProperties, item.pseudoMods]));
    const m = t.match(/사용\s*횟수[^0-9]{0,40}(\d+)/) || t.match(/(\d+)\s*회[^0-9]{0,10}사용/);
    return m ? +m[1] : null;
  };

  const steps = (o) => {
    if (o.min == null || o.min === o.max) return [];
    const span = o.max - o.min;
    if (Number.isInteger(o.min) && Number.isInteger(o.max) && span <= 4)
      return Array.from({ length: span + 1 }, (_, i) => o.min + i);
    const r = (x) => (span > 4 ? Math.round(x) : Math.round(x * 10) / 10);
    return [...new Set([0, .25, .5, .75, 1].map((k) => r(o.min + span * k)))];
  };

  function query({ type, name, disc, hash, thr, neg, uses, rarity, since, collapse, any, min }, sort) {
    const filters = [];
    if (uses) filters.push({ id: "pseudo.pseudo_number_of_uses_remaining", value: { min: uses }, disabled: false });
    if (hash) filters.push({ id: hash, value: thr == null ? {} : neg ? { max: -thr } : { min: thr }, disabled: false });
    const q = {
      status: { option: "securable" }, type,
      stats: [{ type: "and", filters }],
      filters: {},
    };
    if (name) q.name = disc ? { option: name, discriminator: disc } : name;
    else q.filters.type_filters = { filters: { rarity: { option: rarity || "nonunique" } } };
    const tf = {};
    if (since) tf.indexed = { option: since };
    if (collapse) tf.collapse = { option: "true" }; // 판매자당 한 줄
    if (min) tf.price = { min }; // 엑잘 환산가 기준
    if (any) q.stats.push({ type: "count", value: { min: 1 }, filters: any.map((id) => ({ id, disabled: false })) });
    if (since || collapse || min) q.filters.trade_filters = { filters: tf };
    return { query: q, sort: sort || { price: "asc" } };
  }

  const toEx = (p, rates) => {
    if (!p || !(p.amount > 0)) return null;
    if (p.currency === "exalted") return p.amount;
    const r = rates && rates[p.currency];
    return r > 0 ? p.amount * r : null;
  };

  // 판매자 한 명이 여러 개 올린 매물이 시세를 끌고 가지 않도록 판매자당 최저가 1건만
  function summarize(results, rates) {
    const by = new Map(); let skipped = 0;
    results.forEach((r, i) => {
      const v = toEx(r.listing && r.listing.price, rates);
      if (v == null) { skipped++; return; }
      const who = (r.listing.account && r.listing.account.name) || "#" + i;
      if (!by.has(who) || by.get(who) > v) by.set(who, v);
    });
    let a = [...by.values()];
    // 무리에서 혼자 뚝 떨어진 미끼·실수 가격은 뺀다
    const mid = median(a); if (a.length >= 5) a = a.filter((v) => v >= mid * 0.5);
    return { min: a.length ? Math.min(...a) : null, med: median(a), sample: a.length, skipped };
  }

  // 거래소가 가격순으로 줄 세운 결과에서 거래소가 쓰는 환율을 역산한다.
  // 예: 24엑 < 2카 < 25엑 이면 1카는 12~12.5엑
  function rateFromOrder(lists, cur, rates) {
    const lo = [], hi = [];
    for (const l of lists) {
      const v = l.map((p) => (p.currency === cur ? { n: p.amount } : { ex: toEx(p, rates) })).filter((x) => x.n > 0 || x.ex > 0);
      for (let i = 0; i + 1 < v.length; i++) {
        if (v[i].ex && v[i + 1].n) lo.push(v[i].ex / v[i + 1].n);
        if (v[i].n && v[i + 1].ex) hi.push(v[i + 1].ex / v[i].n);
      }
    }
    if (!lo.length || !hi.length) return null;
    let best = null;
    for (const k of [...lo, ...hi]) {
      const bad = lo.filter((x) => x > k * 1.001).length + hi.filter((x) => x < k * 0.999).length;
      if (!best || bad < best.bad) best = { bad, ks: [k] }; else if (bad === best.bad) best.ks.push(k);
    }
    return best.bad <= (lo.length + hi.length) * 0.25 ? (Math.min(...best.ks) + Math.max(...best.ks)) / 2 : null;
  }

  function rateFrom(res) {
    const v = [];
    for (const r of Object.values(res.result || {}))
      for (const o of (r.listing && r.listing.offers) || []) {
        const x = o.exchange && o.exchange.amount, y = o.item && o.item.amount;
        if (x > 0 && y > 0) v.push(x / y);
      }
    return median(v.sort((a, b) => a - b).slice(0, 15));
  }

  // ---- 게임 내 보관함 검색용 짧은 정규식 ----
  const BASE = ["아이템 종류: 서판", "아이템 희귀도: 마법", "아이템 희귀도: 희귀", "아이템 레벨:", "잔여 사용 횟수 회",
    "전용 지도 장치에서 지도에 속성을 부여할 수 있습니다.", "타락", "미확인", "속성 부여", "접두어 속성 부여", "접미어 속성 부여"];
  const lines = (t) => t.split(" / ");
  // 숫자만 다르고 문구가 같은 옵션은 게임 검색으로 구분할 수 없으므로 한 묶음으로 본다
  const wording = (t) => t.replace(/#|\d+(\.\d+)?/g, "#");
  function shortRegex(cat, extra) {
    const out = {}, keys = Object.keys(cat);
    for (const k of keys) {
      const rest = [...BASE, ...(extra || [])];
      for (const j of keys) if (wording(cat[j].text) !== wording(cat[k].text)) rest.push(...lines(cat[j].text));
      const segs = lines(cat[k].text)[0].split(/[#\d.%+\-()]+/).map((s) => s.trim()).filter(Boolean);
      let best = null;
      for (let len = 2; len <= 8 && !best; len++)
        for (const s of segs) for (let i = 0; i + len <= s.length; i++) {
          const c = s.slice(i, i + len);
          if (c !== c.trim()) continue;
          if (!rest.some((x) => x.includes(c))) { best = c; break; }
        }
      if (!best || best.length > 5) {
        const s = lines(cat[k].text)[0].replace(/[^가-힣A-Za-z ]/g, "\u0000"), n = s.length;
        let pair = null;
        for (let L = 2; L <= 5 && !pair; L++) for (let a = 1; a < L && !pair; a++) {
          const b = L - a;
          for (let i = 0; i + a <= n && !pair; i++) for (let j = i + a; j + b <= n; j++) {
            const x = s.slice(i, i + a), y = s.slice(j, j + b);
            if (/[\u0000 ]/.test(x + y)) continue;
            const re = new RegExp(x + ".*" + y);
            if (!rest.some((t) => re.test(t))) { pair = x + ".*" + y; break; }
          }
        }
        if (pair && (!best || pair.length < best.length)) best = pair;
      }
      const line = lines(cat[k].text)[0];
      for (let n = 1; n <= 8 && !best; n++) {
        const c = line.slice(0, n);
        if (/^[가-힣 ]*[가-힣]$/.test(c) && !rest.some((x) => x.startsWith(c))) best = "^" + c;
      }
      out[k] = best;
    }
    return out;
  }
  function joinRegex(parts, limit) {
    const out = []; let cur = "";
    for (const p of [...new Set(parts.filter(Boolean))]) {
      const next = cur ? cur + "|" + p : p;
      if (next.length + 2 > limit && cur) { out.push(`"${cur}"`); cur = p; } else cur = next;
    }
    if (cur) out.push(`"${cur}"`);
    return out;
  }

  // ---- 거래소 요청 제한을 서버 응답 헤더대로 지키는 대기열 ----
  const DEFAULTS = { search: [[5, 10], [15, 60], [30, 300]], fetch: [[12, 4], [16, 12]], exchange: [[5, 15], [10, 90], [30, 300]] };
  class Limiter {
    constructor(saved, now) {
      this.now = now || Date.now;
      this.s = saved || {};
      for (const k in DEFAULTS) this.s[k] = this.s[k] || { rules: DEFAULTS[k], log: [], until: 0 };
    }
    // 한도의 80%까지만 사용. 나머지는 직접 거래소를 검색할 몫.
    wait(kind) {
      const b = this.s[kind], t = this.now();
      let w = b.until - t;
      for (const [max, win] of b.rules) {
        const cap = Math.max(1, Math.floor(max * 0.8)), ms = win * 1000 + 500;
        const inWin = b.log.filter((x) => t - x < ms);
        if (inWin.length >= cap) w = Math.max(w, inWin[inWin.length - cap] + ms - t);
      }
      return Math.max(0, w);
    }
    hit(kind) {
      const b = this.s[kind], t = this.now();
      const far = Math.max(...b.rules.map((r) => r[1])) * 1000 + 1000;
      b.log = b.log.filter((x) => t - x < far); b.log.push(t);
    }
    sync(kind, headers, status) {
      const b = this.s[kind], t = this.now(), rules = [];
      for (const r of (headers.get("x-rate-limit-rules") || "").split(",").map((x) => x.trim()).filter(Boolean)) {
        const lim = (headers.get("x-rate-limit-" + r) || "").split(","), st = (headers.get(`x-rate-limit-${r}-state`) || "").split(",");
        lim.forEach((l, i) => {
          const [max, win] = l.split(":").map(Number); if (!(max > 0 && win > 0)) return;
          rules.push([max, win]);
          const [used, , ban] = (st[i] || "").split(":").map(Number);
          if (ban > 0) b.until = Math.max(b.until, t + ban * 1000 + 1000);
          const mine = b.log.filter((x) => t - x < win * 1000).length;
          for (let n = mine; n < (used || 0); n++) b.log.push(t);
        });
      }
      if (rules.length) b.rules = rules;
      b.log.sort((x, y) => x - y);
      if (status === 429) b.until = Math.max(b.until, t + (Number(headers.get("retry-after")) || 60) * 1000 + 1000);
    }
  }

  g.PTM = { sleep, clean, median, pickLeague, tabletsFrom, parseMods, usesLeft, learn, steps, query, toEx, summarize, wording, rateFrom, rateFromOrder, shortRegex, joinRegex, Limiter };
})(globalThis);
