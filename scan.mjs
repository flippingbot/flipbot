// ===== DINE VALG =====
const VALG = {
  antall: 100,                // hvor mange items som følges
  alltidMed: [                // disse følges alltid, skriv navnet nøyaktig som på GE
    "Dragon bones",
    "Superior dragon bones",
    "Aldarium",
    "Torva full helm",
    "Torva platebody",
    "Torva platelegs",
    "Torva armour set",
    "Twisted bow",
    "Soulreaper axe",
    "Tumeken's shadow (uncharged)",
    "Saradomin brew(4)",
  ],
  aldriMed: ["Dragon nails"],
  cashPerItem: 60_000_000,    // maks du vil binde i ett item
  totalCash: 600_000_000,     // items som koster mer enn dette merkes i varselet
  minProfitt: 300_000,        // minste forventede profitt for et kjøpsvarsel
  minAvkastning: 1.5,         // prosent etter skatt
  minAvkastningDyre: 0.75,    // samme, for items over 100M
  minHistorikk: 40,           // dager som må være hentet før et item kan varsles
  salgsniva: 0.35,            // lavere = selger raskere, 0.5 = midtprisen siste 14 dager
  kveldsoversikt: 22,         // klokkeslett i Norge, eller null for å slå av
  creationProfitt: 1_000_000, // minste forventede profitt for et creation-varsel
  creationAvkastning: 0.5,    // prosent etter skatt
  creationCash: 450_000_000,  // maks du vil binde i én creation-flip
  nyheter: [                  // kilder for nyhetsvarsler, [navn, adresse]
    ["OSRS", "https://secure.runescape.com/m=news/latest_news.rss?oldschool=true"],
    ["YouTube", "https://www.youtube.com/feeds/videos.xml?channel_id=UC0j1MpbiTFHYrUjOTwifW_w"],
  ],
  sak: 1,                     // nummeret på GitHub-saken som mobilen skriver til
};
// =====================
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const API = process.env.API || "https://prices.runescape.wiki/api/v2/osrs";
const HOOK = process.env.DISCORD_WEBHOOK || "";
const GH = process.env.GH_API || "https://api.github.com", TOKEN = process.env.GITHUB_TOKEN || "";
const REPO = process.env.GITHUB_REPOSITORY || "lokal";
const PAUSE = +(process.env.PAUSE ?? 900);
const DAYS = 56, PER_RUN = 500, HR = 3600, DAY = 86400;
const EX = new Set("Energy potion(1)|Energy potion(2)|Energy potion(3)|Energy potion(4)|Bronze arrow|Iron arrow|Steel arrow|Bronze dart|Iron dart|Steel dart|Mind rune|Bass|Bread|Cake|Cooked chicken|Cooked meat|Herring|Lobster|Mackerel|Meat pie|Pike|Salmon|Shrimps|Tuna|Ardougne teleport|Camelot teleport|Civitas illa fortis teleport|Falador teleport|Kourend castle teleport|Lumbridge teleport|Varrock teleport|Games necklace(8)|Ring of dueling(8)|Teleport to house|Chisel|Gardening trowel|Glassblowing pipe|Hammer|Needle|Pestle and mortar|Rake|Saw|Secateurs|Seed dibber|Shears|Spade|Watering can".toLowerCase().split("|"));

export const net = (p, n) => p - (EX.has(n.toLowerCase()) ? 0 : Math.min(5e6, Math.floor(p * .02 + 1e-9)));
export const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;
export function quant(a, q) { if (!a.length) return NaN; const s = Float64Array.from(a).sort(), i = (s.length - 1) * q, l = Math.floor(i); return s[l] + (s[Math.min(l + 1, s.length - 1)] - s[l]) * (i - l); }
const rank = (a, v) => a.length ? a.filter(x => x <= v).length / a.length : null;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Oslo", hour: "2-digit", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit" });
export function oslo(t) { const o = {}; for (const p of fmt.formatToParts(t * 1000)) o[p.type] = p.value; return { h: +o.hour, d: `${o.year}-${o.month}-${o.day}` }; }

/* Finner beste tidsluke på halvparten av dagene og måler den på den andre halvparten.
   rows: [gruppe][luke] = avvik fra snitt. dir -1 = billigst, 1 = dyrest */
export function pattern(rows, dir, width) {
  const n = rows[0]?.length || 0, win = (r, s) => { const v = []; for (let k = 0; k < width; k++) { const x = r[(s + k) % n]; if (x != null) v.push(x); } return v.length ? mean(v) : null; };
  const best = R => { let b = -1, bv = -Infinity; for (let s = 0; s < n; s++) { const v = R.map(r => win(r, s)).filter(x => x != null); if (v.length < R.length * .6 || !v.length) continue; const m = dir * mean(v); if (m > bv) { bv = m; b = s; } } return b; };
  if (rows.length < 10) return null;
  const out = [];
  for (const k of [0, 1]) {
    const s = best(rows.filter((_, i) => i % 2 === k)); if (s < 0) return null;
    for (const r of rows.filter((_, i) => i % 2 !== k)) { const x = win(r, s), m = mean(r.filter(v => v != null)); if (x != null) out.push(dir * (x - m)); }
  }
  const m = mean(out), sd = Math.sqrt(mean(out.map(x => (x - m) ** 2)) * out.length / Math.max(1, out.length - 1)), t = sd ? m / (sd / Math.sqrt(out.length)) : 0;
  return { start: best(rows), gain: m, sure: t > 3 && m >= .002 ? 2 : t > 1.7 && m >= .001 ? 1 : 0, n: rows.length };
}
const avgRows = (rows, n) => Array.from({ length: n }, (_, i) => { const v = rows.map(r => r[i]).filter(x => x != null); return v.length ? +(mean(v) * 100).toFixed(2) : null; });

export function hourly(H) { // H: sammenhengende timer {t,lo,hi}
  const L = new Map(), U = new Map();
  for (let i = 12; i < H.length - 12; i++) {
    if (!H[i].lo && !H[i].hi) continue;
    const w = H.slice(i - 12, i + 12), l = w.map(x => x.lo).filter(Boolean), u = w.map(x => x.hi).filter(Boolean);
    if (l.length < 16 || u.length < 16) continue;
    const z = oslo(H[i].t);
    for (const [M, v, a] of [[L, H[i].lo, l], [U, H[i].hi, u]]) { if (!v) continue; if (!M.has(z.d)) M.set(z.d, Array(24).fill(null)); M.get(z.d)[z.h] = v / mean(a) - 1; }
  }
  const ok = M => [...M.values()].filter(r => r.filter(x => x != null).length >= 16), l = ok(L), u = ok(U);
  return { lo: avgRows(l, 24), hi: avgRows(u, 24), buy: pattern(l, -1, 3), sell: pattern(u, 1, 3) };
}
export function weekly(D) { // D: dager {timestamp,avgLowPrice,avgHighPrice}, 0 = mandag
  const mk = key => { const W = new Map(); for (let i = 3; i < D.length - 3; i++) { const v = D[i][key], a = D.slice(i - 3, i + 4).map(x => x[key]).filter(Boolean); if (!v || a.length < 6) continue; const d = Math.floor(D[i].timestamp / DAY) + 3, w = Math.floor(d / 7); if (!W.has(w)) W.set(w, Array(7).fill(null)); W.get(w)[d % 7] = v / mean(a) - 1; } return [...W.values()].filter(r => r.filter(x => x != null).length >= 6); };
  const l = mk("avgLowPrice"), u = mk("avgHighPrice");
  return { lo: avgRows(l, 7), hi: avgRows(u, 7), buy: pattern(l, -1, 1), sell: pattern(u, 1, 1) };
}
export function backtest(H, name, minRoi) { // samme regel som varslene, uten å se fremover
  const W = 336, r = [], T = []; let i = W;
  while (i < H.length - 24) {
    const x = H[i]; if (!x.lo) { i++; continue; }
    const w = H.slice(i - W, i), lo = w.map(a => a.lo).filter(Boolean), hi = w.map(a => a.hi).filter(Boolean);
    if (lo.length < W * .6 || hi.length < W * .6) { i++; continue; }
    const target = Math.floor(quant(hi, VALG.salgsniva)), p = x.lo;
    if (rank(lo, p) > .15 || net(target, name) / p - 1 < minRoi) { i++; continue; }
    let e = null, last = p, j = i + 1;
    for (; j < H.length && j <= i + 96; j++) { if (H[j].lo) last = H[j].lo; if (H[j].hi >= target) { e = target; break; } }
    if (e === null && j >= H.length) break;
    r.push(net(e ?? last, name) / p - 1); if (e !== null) T.push(j - i); i = j + 1;
  }
  return { n: r.length, win: r.length ? r.filter(x => x > 0).length / r.length : null, mean: r.length ? mean(r) : null, hours: T.length ? Math.round(quant(T, .5)) : null };
}
export function analyse(it, H, D, latest, now, V = VALG) {
  const real = H.filter(x => x.lo && x.hi), H28 = H.slice(-672), lows = H28.map(x => x.lo).filter(Boolean), highs = H28.map(x => x.hi).filter(Boolean);
  const o = { id: it.id, name: it.name, limit: it.limit, days: Math.round(real.length / 24) };
  const klar = o.days >= 14 && H.filter(x => x.f !== false).length >= V.minHistorikk * 24;
  if (real.length < 24) return { ...o, status: "data" };
  const lastLo = H.findLast(x => x.lo).lo, lastHi = H.findLast(x => x.hi).hi;
  // siste handel brukes bare når den er fersk og stemmer med siste times snitt
  const pick = (p, t, ref) => p && now - t < 3600 && Math.abs(p / ref - 1) < .04 ? p : ref;
  o.lo = Math.round(pick(latest?.low, latest?.lowTime, lastLo)); o.hi = Math.round(pick(latest?.high, latest?.highTime, lastHi));
  o.pct = rank(lows, o.lo); o.pctHi = rank(highs, o.hi);
  const dl = D.map(x => x.avgLowPrice).filter(Boolean); o.pct6m = dl.length > 60 ? rank(dl, o.lo) : null;
  o.range = [Math.round(quant(lows, .02)), Math.round(quant(highs, .98))];
  const h14 = H.slice(-336).map(x => x.hi).filter(Boolean); o.target = Math.floor(quant(h14, VALG.salgsniva));
  o.hour = hourly(H); o.week = weekly(D); const minRoi = o.lo > 1e8 ? V.minAvkastningDyre : V.minAvkastning; o.bt = backtest(H, it.name, minRoi / 100);
  const vol = H.slice(-72).reduce((a, x) => a + Math.min(x.lv || 0, x.hv || 0), 0) / 3;
  o.qty = Math.floor(Math.min(it.limit * 2, vol * .1, V.cashPerItem / o.lo)); if (!o.qty && vol >= 5 && V.alltidMed.some(n => n.toLowerCase() === it.name.toLowerCase())) o.qty = 1; o.over = o.lo > V.totalCash; o.vol = Math.round(vol);
  o.roi = net(o.target, it.name) / o.lo - 1; o.profit = Math.round((net(o.target, it.name) - o.lo) * o.qty);
  const lm = a => mean(a.map(x => x.lo).filter(Boolean)), fast = lm(H.slice(-3)) / lm(H.slice(-27, -3)) - 1;
  const trend = dl.length > 45 ? mean(dl.slice(-7)) / mean(dl.slice(-37, -7)) - 1 : 0;
  o.trend = trend; o.spark = []; for (let i = 0; i < H28.length; i += 6) { const v = H28.slice(i, i + 6).filter(x => x.lo && x.hi).map(x => (x.lo + x.hi) / 2); o.spark.push(v.length ? +mean(v).toPrecision(6) : null); }
  const good = o.roi * 100 >= minRoi && o.profit >= V.minProfitt;
  // kjøpssignalet må ha gått i pluss minst to ganger før på samme item
  o.ok = o.bt.n >= 2 && o.bt.mean > 0; o.even = EX.has(it.name.toLowerCase()) ? o.lo : Math.min(Math.ceil(o.lo / .98), o.lo + 5e6);
  // grensen den raske prisvakten ser etter mellom kjøringene
  const sl = [...lows].sort((a, b) => a - b), nt = net(o.target, it.name);
  o.buyAt = klar && o.qty && fast >= -.05 && trend >= -.12 && o.ok ? Math.floor(Math.min(sl[Math.max(0, Math.floor(sl.length * .15) - 1)], nt / (1 + minRoi / 100), nt - V.minProfitt / o.qty)) : 0;
  o.ref = Math.round(lastLo);
  o.status = !klar ? "data" : fast < -.05 || trend < -.12 ? "faller" : o.pct <= .15 && good && o.ok ? "kjop" : o.pctHi >= .85 ? "dyr" : o.pct <= .25 ? "billig" : "vent";
  return o;
}

/* ---------- henting ---------- */
async function get(p) { for (let a = 0; ; a++) { try { const r = await fetch(API + p, { headers: { "User-Agent": `flip-varsler personlig prisanalyse (github.com/${REPO})` } }); if (!r.ok) throw Error(`${p}: HTTP ${r.status}`); const d = await r.json(); await sleep(PAUSE); return d; } catch (e) { if (a >= 2) throw e; await sleep(PAUSE * 4 * (a + 1)); } } }
const base = n => n.replace(/\s*\(\d+\)$/, "").toLowerCase();

async function choose(map, now) {
  const t0 = Math.floor(now / HR) * HR - 2 * HR, S = []; for (let i = 0; i < 24; i++) S.push((await get(`/1h?timestamp=${t0 - i * 2 * HR}`)).data);
  const c = [];
  for (const it of map) {
    if (!it.limit || it.name === "Old school bond" || VALG.aldriMed.some(n => n.toLowerCase() === it.name.toLowerCase())) continue;
    const x = S.map(s => s[it.id]).filter(Boolean), lo = x.map(d => d.avgLowPrice).filter(Boolean), hi = x.map(d => d.avgHighPrice).filter(Boolean);
    if (lo.length < 20 || hi.length < 20) continue;
    const p = quant(lo, .5), v = x.reduce((a, d) => a + Math.min(d.lowPriceVolume, d.highPriceVolume), 0);
    const cash = Math.min(it.limit * 2, v * .1, VALG.cashPerItem / p) * p; if (cash < 5e6) continue;
    c.push({ it, cash, s: cash * (net(quant(hi, .9), it.name) - quant(lo, .1)) / p });
  }
  c.sort((a, b) => b.s - a.s); const out = [];
  for (const x of c.slice(0, 150)) {
    const D = (await get(`/timeseries?id=${x.it.id}&lookback=30d`)).data, lo = D.map(d => d.avgLowPrice).filter(Boolean), hi = D.map(d => d.avgHighPrice).filter(Boolean);
    if (lo.length < 80 || hi.length < 80) continue;
    const a = quant(lo, .2), sw = (net(quant(hi, .8), x.it.name) - a) / a, tr = Math.abs(mean(lo.slice(-28)) / mean(lo.slice(0, 28)) - 1);
    if (sw > 0) out.push({ it: x.it, s: sw * x.cash * (1 - Math.min(.8, tr * 3)) });
  }
  return out.sort((a, b) => b.s - a.s).map(x => x.it.id);
}
const N = x => Math.round(x).toLocaleString("nb-NO"), g = x => { const a = Math.abs(x), d = v => v.toLocaleString("nb-NO", { maximumFractionDigits: v < 100 ? 1 : 0 }); return (x < 0 ? "−" : "") + (a >= 1e6 ? d(a / 1e6) + "M" : a >= 1e3 ? d(a / 1e3) + "K" : N(a)); };
const P = x => (x * 100).toLocaleString("nb-NO", { maximumFractionDigits: 1 }) + " %", hh = h => String(h % 24).padStart(2, "0"), DN = ["mandag", "tirsdag", "onsdag", "torsdag", "fredag", "lørdag", "søndag"];
// knapp under varselet som åpner fersk salgspris
const SIDE = `https://${REPO.split("/")[0]}.github.io/${REPO.split("/")[1]}/salg.html`;
function pakk(E) {
  const b = E.filter(e => e.salg).map(e => ({ type: 2, style: 5, label: `Ny salgspris: ${e.salg.navn}`.slice(0, 80), url: `${SIDE}?id=${e.salg.id}&k=${Math.round(e.salg.k)}&n=${e.salg.n}&t=${Math.round(e.salg.t)}` })), rows = [];
  for (let i = 0; i < b.length; i += 5) rows.push({ type: 1, components: b.slice(i, i + 5) });
  return { embeds: E.map(({ salg, ...e }) => e), ...(rows.length ? { components: rows } : {}) };
}
async function discord(body) {
  if (!HOOK) { console.log("Ingen DISCORD_WEBHOOK:", JSON.stringify(body)); return false; }
  for (let i = 0; i < 3; i++) { try { const r = await fetch(HOOK + (body.components ? "?with_components=true" : ""), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "Flip-varsler", allowed_mentions: { parse: [] }, ...body }) }); if (r.ok) return true; if (r.status === 400 && body.components) { const { components, ...uten } = body; return discord(uten); } if (r.status !== 429) { console.error("Discord svarte", r.status); return false; } await sleep(2000 * (i + 1)); } catch (e) { console.error("Discord feilet", e.message); await sleep(1000); } }
  return false;
}
const link = id => `https://prices.runescape.wiki/osrs/item/${id}`;
function buyMsg(o) {
  const f = [{ name: "By", value: `${N(o.lo)} × ${N(o.qty)}`, inline: true }, { name: "Selg for", value: N(o.target), inline: true }, { name: "Mulig profitt", value: `${g(o.profit)} (${P(o.roi)})`, inline: true }];
  const l = [`Billigere enn ${Math.round((1 - o.pct) * 100)} % av de siste 28 dagene.`];
  if (o.pct6m != null) l.push(o.pct6m < .3 ? "Lav også mot siste halvår." : o.pct6m > .7 ? "Men høy mot siste halvår." : "Midt på treet mot siste halvår.");
  if (o.bt.n) l.push(`Samme signal tidligere: ${Math.round(o.bt.win * o.bt.n)} av ${o.bt.n} ga profitt${o.bt.hours ? `, og salget tok gjerne rundt ${o.bt.hours} timer` : ""}.`);
  l.push(`Går i null ved salg for ${N(o.even)}.`);
  if (o.over) l.push("Koster mer enn cashen du har lagt inn.");
  const b = o.hour.buy, s = o.hour.sell; if (b?.sure) l.push(`Pleier å være billigst kl. ${hh(b.start)}–${hh(b.start + 3)}.`); if (s?.sure) l.push(`Pleier å være dyrest kl. ${hh(s.start)}–${hh(s.start + 3)}.`);
  return { title: `KJØP: ${o.name}`, url: link(o.id), color: 0x5aa9e6, description: l.join("\n"), fields: f };
}

/* ---------- varsler fra mobilen ---------- */
export function tolk(txt) {
  const t = String(txt).replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ").trim(), n = x => +x.replace(/[,. ]/g, "");
  let m = t.match(/offer has finished (buying|selling) ([\d,.]+) (.+?)\.?$/i);
  if (m) return { side: m[1].toLowerCase() === "buying" ? "k" : "s", n: n(m[2]), done: true, name: m[3] };
  m = t.match(/offer has (bought|sold) ([\d,.]+) ?\/ ?([\d,.]+) (.+?)\.?$/i);
  return m ? { side: m[1].toLowerCase() === "bought" ? "k" : "s", n: n(m[2]), done: false, name: m[4] } : null;
}
async function gh(path, method = "GET") {
  const r = await fetch(`${GH}/repos/${REPO}/issues/${path}`, { method, headers: { Authorization: `Bearer ${TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "flipbot" } });
  if (!r.ok) throw Error(`GitHub ${method} ${path}: ${r.status}`); return method === "GET" ? r.json() : null;
}
async function fraMobil(st) { // bare kommentarer fra eieren av repoet teller
  if (!TOKEN) return [];
  try {
    const all = []; for (let p = 1; p < 10; p++) { const c = await gh(`${VALG.sak}/comments?per_page=100&page=${p}`); all.push(...c); if (c.length < 100) break; }
    const mine = all.filter(c => c.author_association === "OWNER").sort((a, b) => a.id - b.id), old = st.last || 0, out = [];
    for (const c of mine) {
      const x = tolk(c.body);
      if (c.id <= old) { if (x) await gh(`comments/${c.id}`, "DELETE").catch(e => console.error(e.message)); continue; } // ryddes først når den er lagret
      st.last = c.id; if (x) { st.phone = true; out.push({ ...x, t: Math.floor(Date.parse(c.created_at) / 1000) }); } else console.warn("Forsto ikke kommentar", c.id);
    }
    return out;
  } catch (e) { console.error("Mobilvarsler:", e.message); return []; }
}
const sum = x => (x?.acc || 0) + (x?.cur || 0);
function tell(o, e) { o ??= { acc: 0, cur: 0 }; if (e.done) { o.acc += e.n; o.cur = 0; } else o.cur = e.n; return o; }

/* ---------- creation: lag eller bryt ned ---------- */
// [navn, materialer [id, antall], ferdige varer [id, antall]]
const LAG = [
  ["Hele Torva-settet av ødelagte deler", [[26376,1],[26378,1],[26380,1],[26394,5]], [[31145,1]]],
  ["Hele Masori (f)-settet av vanlige deler", [[27226,1],[27229,1],[27232,1],[27269,8]], [[27355,1]]],
  ["Hunters' sunlight crossbow", [[29168,1],[10156,1]], [[28869,1]]],
  ["Saturated heart", [[20724,1],[27616,150000]], [[27641,1]]],
  ["Dragon nails", [[31996,1]], [[31406,15]]],
  ["Dragon hunter lance", [[22966,1],[11889,1]], [[22978,1]]],
  ["Primordial boots", [[11840,1],[13231,1]], [[13239,1]]],
  ["Eternal boots", [[6920,1],[13227,1]], [[13235,1]]],
  ["Pegasian boots", [[2577,1],[13229,1]], [[13237,1]]],
  ["Bryophyta's staff", [[1391,1],[22372,1]], [[22368,1]]],
  ["Torva full helm", [[26376,1],[26394,1]], [[26382,1]]],
  ["Torva platebody", [[26378,1],[26394,2]], [[26384,1]]],
  ["Torva platelegs", [[26380,1],[26394,2]], [[26386,1]]],
  ["Oathplate helm", [[30765,450],[30848,2520]], [[30750,1]]],
  ["Oathplate chest", [[30765,450],[30848,2520]], [[30753,1]]],
  ["Oathplate legs", [[30765,450],[30848,2520]], [[30756,1]]],
  ["Hele Oathplate-settet", [[30765,1350],[30848,7560]], [[30744,1]]],
  ["Twinflame staff", [[1391,1],[30628,1],[30631,1]], [[30634,1]]],
  ["Masori mask (f)", [[27226,1],[27269,1]], [[27235,1]]],
  ["Masori body (f)", [[27229,1],[27269,4]], [[27238,1]]],
  ["Masori chaps (f)", [[27232,1],[27269,3]], [[27241,1]]],
  ["Guardian boots", [[11836,1],[21730,1]], [[21733,1]]],
  ["Zaryte crossbow", [[11785,1],[26372,1],[26231,250]], [[26374,1]]],
  ["Burning claws", [[29574,2]], [[29577,1]]],
  ["Webweaver bow (u)", [[22547,1],[27670,1]], [[27652,1]]],
  ["Ursine chainmace (u)", [[22542,1],[27667,1]], [[27657,1]]],
  ["Accursed sceptre (u)", [[22552,1],[27673,1]], [[27662,1]]],
  ["Venator bow (uncharged)", [[27614,5]], [[27612,1]]],
  ["Ring of suffering", [[19529,1],[6573,1],[2357,1],[564,1],[566,20],[565,20]], [[19550,1]]],
  ["Necklace of anguish", [[19529,1],[6573,1],[2357,1],[564,1],[566,20],[565,20]], [[19547,1]]],
  ["Tormented bracelet", [[19529,1],[6573,1],[2357,1],[564,1],[566,20],[565,20]], [[19544,1]]],
  ["Amulet of torture", [[19529,1],[6573,1],[2357,1],[1759,1],[564,1],[566,20],[565,20]], [[19553,1]]],
  ["Amulet of rancour", [[19553,1],[33534,1]], [[29801,1]]],
  ["Necklace of rupture", [[19547,1],[33636,1]], [[33639,1]]],
  ["Toxic staff (uncharged)", [[11791,1],[12932,1]], [[12902,1]]],
  ["Justiciar armour set", [[22326,1],[22327,1],[22328,1]], [[22438,1]]],
  ["Kodai wand", [[6914,1],[21043,1]], [[21006,1]]],
  ["Bryt ned: Tanzanite fang", [[12922,1]], [[12934,20000]]],
  ["Bryt ned: Toxic blowpipe (empty)", [[12924,1]], [[12934,20000]]],
  ["Bryt ned: Serpentine visage", [[12927,1]], [[12934,20000]]],
  ["Bryt ned: Serpentine helm (uncharged)", [[12929,1]], [[12934,20000]]],
  ["Bryt ned: Magic fang", [[12932,1]], [[12934,20000]]],
  ["Bryt ned: Toxic staff → SotD + Magic fang", [[12902,1]], [[11791,1],[12932,1]]],
  ["Bryt ned: Toxic staff → SotD + skjell", [[12902,1]], [[11791,1],[12934,20000]]],
  ["Bryt ned: Toxic trident → Trident + Magic fang", [[12900,1]], [[11908,1],[12932,1]]],
  ["Bryt ned: Toxic trident → Trident + skjell", [[12900,1]], [[11908,1],[12934,20000]]],
  ["Lag: Toxic blowpipe (empty)", [[12922,1]], [[12924,1]]],
  ["Lag: Serpentine helm (uncharged)", [[12927,1]], [[12929,1]]],
  ["Lag: Uncharged toxic trident", [[11908,1],[12932,1]], [[12900,1]]],
];
// deler som også kan lages av andre items: [id, antall deler du får]
const KILDE = { 26394: [[11832, 3], [11834, 2]], 27269: [[11826, 1], [11828, 4], [11830, 3]] };

/* Anbefalt bud på ett materiale. tak = prisen der hele flippen går i null.
   Et salg til lav pris viser hva det høyeste budet var da. For items med få salg prøves flere påslag
   mot siste uke, og det som gir mest forventet profitt (treff × det som er igjen av marginen) velges. */
export function bud(S, last, tak, now) {
  const A = S.filter(x => x.avgLowPrice), ny = A.filter(x => x.timestamp >= now - 72 * HR); if (A.length < 8 || ny.length < 2) return null;
  const vol = ny.reduce((a, x) => a + x.lowPriceVolume, 0) / 3, tynn = vol < 150;
  const ref = (t, n) => { const v = []; for (let i = A.length - 1; i >= 0 && v.length < n; i--) if (A[i].timestamp + HR <= t && (A[i].timestamp >= t - 12 * HR || !v.length)) v.push(A[i].avgLowPrice); return v.length ? Math.max(...v) : null; };
  const fersk = last?.low && now - last.lowTime < 6 * HR && Math.abs(last.low / A.at(-1).avgLowPrice - 1) < .04 ? last.low : 0;
  const r0 = n => Math.max(ref(now, n), n > 1 ? fersk : 0), r = fersk || ref(now, 1);
  if (!tynn) return { bud: Math.round(r), siste: Math.round(r), vol, tynn };
  const prov = (p, n) => { let k = 0, ok = 0; for (let t = A[0].timestamp + 12 * HR; t <= now - 12 * HR; t += HR) { const b = ref(t, n); if (!b) continue; k++; if (A.some(x => x.timestamp >= t && x.timestamp < t + 12 * HR && x.avgLowPrice <= b * (1 + p))) ok++; } return k ? ok / k : 0; };
  let best = null;
  // siste salg alene, eller det høyeste av de tre siste
  for (const n of [1, 3]) for (const p of [.0005, .001, .002, .003, .004, .005, .0075, .01, .015]) {
    const b = (n > 1 ? r0(n) : r) * (1 + p), igjen = tak - b; if (best && b - r > (tak - r) * .4) break; // spis aldri mer enn 40 % av marginen
    const treff = prov(p, n), ev = treff * igjen; if (!best || ev > best.ev * 1.02) best = { ev, treff, b };
  }
  // tallet legges like over runde bud, der de andre ofte ligger
  const steg = 10 ** Math.max(0, Math.floor(Math.log10(r)) - 4), maks = Math.floor(r + (tak - r) * .6), b = Math.min(Math.ceil(best.b / steg) * steg + Math.max(1, Math.round(steg / 90)), Math.max(maks, Math.round(r) + 1));
  return { bud: b, siste: Math.round(r), treff: best.treff, maks, vol, tynn };
}
export async function creation(latest, byId, now, hent, V = VALG) {
  const L = i => latest[i], navn = i => byId.get(i)?.name || String(i), c = [];
  for (const [navnR, mats, outs] of LAG) {
    if (![...mats, ...outs].every(([i]) => L(i)?.low && L(i)?.high && byId.has(i))) continue;
    const inn = outs.reduce((a, [i, q]) => a + net(L(i).high, navn(i)) * q, 0), ut = mats.reduce((a, [i, q]) => a + Math.min(L(i).low, ...(KILDE[i] || []).map(([k, n]) => (L(k)?.low || Infinity) / n)) * q, 0);
    if (inn > ut) c.push({ navnR, mats, outs, s: (inn - ut) * Math.min(Math.max(1, V.creationCash / ut), ...mats.map(([i, q]) => (byId.get(i).limit || 1e9) / q)) });
  }
  c.sort((a, b) => b.s - a.s); const cache = new Map(), R = [];
  const serie = async i => { if (!cache.has(i)) cache.set(i, (await hent(`/timeseries?id=${i}&lookback=7d`)).data || []); return cache.get(i); };
  for (const x of c.filter(x => x.s >= V.creationProfitt / 2).slice(0, 14)) {
    const sel = []; let netto = 0, mangler = false;
    for (const [i, q] of x.outs) {
      const S = await serie(i), h = S.filter(r => r.avgHighPrice && r.timestamp >= now - 12 * HR), v = S.filter(r => r.timestamp >= now - 72 * HR).reduce((a, r) => a + r.highPriceVolume, 0) / 3;
      if (h.length < 3) { mangler = true; break; }
      const med = quant(h.map(r => r.avgHighPrice), .5), nå = now - L(i).highTime < 2 * HR ? L(i).high : med, p = Math.floor(Math.min(med, Math.max(nå, med * .97)));
      sel.push({ id: i, navn: navn(i), q, pris: p, vol: v }); netto += net(p, navn(i)) * q;
    }
    if (mangler) continue;
    // startpris per materiale, og billigste vei dit
    const M = [];
    for (const [i, q] of x.mats) {
      let b = null;
      for (const [k, n] of [[i, 1], ...(KILDE[i] || [])]) { if (!L(k)?.low) continue; const S = await serie(k), y = bud(S, L(k), Infinity, now); if (y && y.vol >= 3 && (!b || y.siste / n < b.y.siste / b.n * .99)) b = { k, n, y, S }; }
      if (!b) { mangler = true; break; } M.push({ id: b.k, navn: navn(b.k), n: b.n, q, S: b.S, y: b.y });
    }
    if (mangler) continue;
    const sum0 = M.reduce((a, m) => a + m.y.siste / m.n * m.q, 0); if (sum0 >= netto) continue;
    for (const m of M) { const andre = sum0 - m.y.siste / m.n * m.q; m.y = bud(m.S, L(m.id), (netto - andre) / m.q * m.n, now); }
    const kost = M.reduce((a, m) => a + m.y.bud / m.n * m.q, 0), per = netto - kost;
    const stk = Math.min(V.creationCash / kost, ...M.map(m => Math.min(byId.get(m.id).limit || 1e9, Math.max(m.y.vol * .15, m.y.vol >= Math.max(3, 2 * m.q / m.n) ? m.q / m.n : 0)) * m.n / m.q), ...sel.map(o => Math.max(o.vol * .15, o.vol >= Math.max(3, 2 * o.q) ? o.q : 0) / o.q));
    const ant = Math.floor(stk + 1e-9); if (ant < 1) continue;
    R.push({ navn: x.navnR, ant, kost: Math.round(kost), per: Math.round(per), profitt: Math.round(per * ant), roi: per / kost,
      mats: M.map(m => ({ id: m.id, navn: m.navn, antall: Math.ceil(m.q * ant / m.n), bud: m.y.bud, siste: m.y.siste, tynn: m.y.tynn, treff: m.y.treff, maks: m.y.maks, til: m.n > 1 || x.mats.every(([i]) => i !== m.id) ? 1 : 0 })), ut: sel.map(o => ({ id: o.id, navn: o.navn, antall: o.q * ant, pris: o.pris })) });
  }
  return R.sort((a, b) => b.profitt - a.profitt);
}
export function lagMsg(o, nytt, ferdig = []) {
  const l = ["**By**", ...o.mats.map(m => ferdig.includes(m.id) ? `${m.navn}: kjøpt` : `${m.navn}${m.til ? " (knuses til deler)" : ""}: **${N(m.bud)}** × ${N(m.antall)}${m.tynn ? `\n-# siste ${N(m.siste)} · maks ${N(m.maks)} · ville truffet innen 12 t ${Math.round(m.treff * 100)} % av siste uke` : ""}`), "**Selg**", ...o.ut.map(u => `${u.navn}: **${N(u.pris)}** × ${N(u.antall)}`)];
  return { title: `${nytt ? "NYTT BUD" : "CREATION"}: ${o.navn}`.slice(0, 250), url: link(o.mats[0].id), color: nytt ? 0xb98ae6 : 0x8a6ae6, description: (nytt ? "Noen har trolig lagt et høyere bud. Flippen er fortsatt god.\n" : "") + l.join("\n"), fields: [{ name: "Profitt", value: `${g(o.profitt)} (${P(o.roi)})`, inline: true }, { name: "Binder", value: g(o.kost * o.ant), inline: true }] };
}
// hvilke creation-varsler som skal sendes nå
export function lagVarsler(R, mem, now, V = VALG) {
  const ut = []; let nye = 0;
  for (const k in mem) if (now - mem[k].t > DAY) delete mem[k];
  for (const o of R) {
    if (o.profitt < V.creationProfitt || o.roi * 100 < V.creationAvkastning) continue;
    const m = mem[o.navn];
    if (!m) { // samme del i et annet aktivt varsel gir ikke enda en melding
      const i = o.mats[0].id; if (Object.values(mem).some(x => x.bud[i]) || ut.some(x => x.o.mats.some(y => y.id === i))) continue;
      if (nye++ < 3) ut.push({ o, ny: false }); continue; }
    // overbudt: et nyere salg har gått for mer enn budet du fikk
    if (m.n < 4 && now - m.sist >= 2 * HR && o.mats.some(x => x.tynn && !m.ferdig.includes(x.id) && m.bud[x.id] && x.siste > m.bud[x.id])) ut.push({ o, ny: true });
  }
  return ut;
}

/* ---------- nyheter ---------- */
const tekst = s => (s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " ").replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&quot;/g, '"').replace(/&apos;|&rsquo;|&lsquo;/g, "'").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\u2019/g, "'").replace(/\s+/g, " ").trim();
export function lesFeed(x) {
  const t = (b, n) => tekst(b.match(new RegExp(`<${n}[^>]*>([\\s\\S]*?)</${n}>`))?.[1]);
  return [...x.matchAll(/<(item|entry)>[\s\S]*?<\/\1>/g)].map(([b]) => ({ tittel: t(b, "title"), url: t(b, "link") || tekst(b.match(/<link[^>]*href="([^"]+)"/)?.[1]), type: t(b, "category"), om: t(b, "description").slice(0, 300), bilde: b.match(/<enclosure[^>]*url="(https:[^"]+)"/)?.[1] }))
    .filter(n => n.tittel && /^https:/.test(n.url) && !n.url.includes("/shorts/"));
}
// items som kan handles på GE og som nevnes i nyheten, de du følger først
export function nevnt(txt, map, fulgt) {
  const T = ` ${txt.toLowerCase()} `, f = new Set(fulgt), v = map.filter(i => i.name.length >= 9 && i.name.includes(" ") && T.includes(i.name.toLowerCase())).filter(i => new RegExp(`[^a-z]${i.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z])`).test(T));
  return v.filter(i => !v.some(j => j !== i && j.name.length > i.name.length && j.name.toLowerCase().includes(i.name.toLowerCase()))).sort((a, b) => f.has(b.id) - f.has(a.id) || b.name.length - a.name.length).slice(0, 12).map(i => i.name);
}
const side = async u => { const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0 (compatible; flip-varsler)" }, signal: AbortSignal.timeout(15000) }); if (!r.ok) throw Error(`${u}: HTTP ${r.status}`); return r.text(); };
export async function nyheter(st, map, ids, now, hent = side, send = discord) {
  st.nytt ||= {}; let ant = 0;
  for (const [navn, url] of VALG.nyheter) {
    const m = st.nytt[navn] ||= { sett: null, ok: now };
    try {
      const L = lesFeed(await hent(url)); if (!L.length) throw Error(`${navn}: tom feed`);
      m.ok = now; m.sagt = false;
      if (!m.sett) { // første gang: vis siste nyhet, så du ser at det virker
        if (await send({ content: `Nyhetsvarsel er på for **${navn}**. Siste nå: [${L[0].tittel}](${L[0].url})` })) m.sett = L.map(n => n.url);
        continue;
      }
      for (const n of L.filter(n => !m.sett.includes(n.url)).slice(0, 5).reverse()) {
        let it = []; if (navn === "OSRS") try { const h = await hent(n.url); it = nevnt(tekst(h.replace(/<(script|style)[\s\S]*?<\/\1>/g, " ")), map, ids); } catch (e) { console.error("Nyhet:", e.message); }
        const e = { title: `NYHET: ${n.tittel}`.slice(0, 250), url: n.url, color: 0xd9534f, description: [n.om, it.length ? `**Nevner:** ${it.join(", ")}` : ""].filter(Boolean).join("\n\n") || undefined, footer: { text: [navn, n.type].filter(Boolean).join(" · ") } };
        if (n.bilde) e.thumbnail = { url: n.bilde };
        if (await send({ embeds: [e] })) { m.sett.unshift(n.url); ant++; }
      }
      m.sett = m.sett.slice(0, 200);
    } catch (e) {
      console.error("Nyheter:", e.message);
      if (now - m.ok > DAY && !m.sagt) m.sagt = await send({ content: `Jeg har ikke fått hentet nyheter fra ${navn} på et døgn.` });
    }
  }
  return ant;
}

export async function main(dir, now = Math.floor(Date.now() / 1000)) {
  const rd = (f, d) => fs.existsSync(`${dir}/${f}`) ? JSON.parse(fs.readFileSync(`${dir}/${f}`, "utf8")) : d;
  const st = rd("state.json", { auto: null, sets: [], sig: [], log: [], hello: false, digest: "", cool: {}, week: {} }), hist = rd("hist.json", {});
  const map = await get("/mapping"), byId = new Map(map.map(x => [x.id, x])), byName = new Map(map.map(x => [x.name.toLowerCase(), x]));
  if (!st.auto) st.auto = await choose(map, now);
  const ids = [], used = new Set(), miss = [], add = it => { if (!it || used.has(base(it.name)) || ids.length >= VALG.antall) return; used.add(base(it.name)); ids.push(it.id); };
  for (const n of VALG.alltidMed) { const it = byName.get(n.toLowerCase()); it && it.limit ? add(it) : miss.push(n); }
  for (const i of st.auto) { const it = byId.get(i); if (it && !VALG.aldriMed.some(n => n.toLowerCase() === it.name.toLowerCase())) add(it); }
  if (miss.length) console.warn("Fant ikke:", miss.join(", "));
  const key = JSON.stringify(ids); let si = st.sets.findIndex(s => JSON.stringify(s) === key); if (si < 0) si = st.sets.push(ids) - 1;
  // timeshistorikk: nyeste først, resten fylles på over flere kjøringer
  const end = Math.floor(now / HR) * HR - HR, start = end - (DAYS * 24 - 1) * HR; let n = 0;
  for (const t in hist) if (+t < start) delete hist[t];
  for (let t = end; t >= start && n < PER_RUN; t -= HR) {
    const h = hist[t]; if (h && ids.every(i => st.sets[h.s]?.includes(i))) continue;
    let d; try { d = (await get(`/1h?timestamp=${t}`)).data || {}; } catch (e) { console.error(e.message); break; }
    n++; const r = { s: si }; for (const i of ids) { const x = d[i]; if (x) r[i] = [x.avgLowPrice || 0, x.avgHighPrice || 0, x.lowPriceVolume || 0, x.highPriceVolume || 0]; } 
    if (Object.keys(d).length || now - t > 3 * HR) hist[t] = r;
  }
  const left = Math.round((end - start) / HR + 1 - Object.values(hist).filter(h => ids.every(i => st.sets[h.s]?.includes(i))).length);
  const latest = (await get("/latest")).data, today = oslo(now).d, items = [];
  for (const i of ids) {
    if (st.week[i]?.d !== today) { try { st.week[i] = { d: today, D: (await get(`/timeseries?id=${i}&lookback=6m`)).data }; } catch (e) { console.error(e.message); } }
    const H = []; for (let t = start; t <= end; t += HR) { const x = hist[t]?.[i]; H.push({ t, f: !!st.sets[hist[t]?.s]?.includes(i), lo: x?.[0] || null, hi: x?.[1] || null, lv: x?.[2] || 0, hv: x?.[3] || 0 }); }
    items.push({ ...analyse(byId.get(i), H, st.week[i]?.D || [], latest[i], now), H });
  }
  for (const k of Object.keys(st.week)) if (!ids.includes(+k)) delete st.week[k];
  // følg opp tidligere kjøpsvarsler
  const E = [], cur = new Map(items.map(o => [o.id, o]));
  st.tips = (st.tips || []).filter(s => now - s.t < 1.5 * DAY);
  for (const e of await fraMobil(st)) {
    const id = byName.get(e.name.toLowerCase())?.id; if (!id) { console.warn("Ukjent item:", e.name); continue; }
    if (e.side === "k" && e.done) for (const m of Object.values(st.lag || {})) if (m.bud[id] && !m.ferdig.includes(id)) m.ferdig.push(id);
    let s = st.sig.find(x => x.id === id);
    if (!s && e.side === "k") { s = st.tips.find(x => x.id === id); if (s) { st.tips.splice(st.tips.indexOf(s), 1); st.sig.push(s); } }
    if (!s) continue; // egne flips, som creation, blandes ikke inn
    const o = cur.get(id), hi = o?.hi || s.target;
    if (e.side === "k") {
      s.k = tell(s.k, e); s.fill ||= e.t;
      if (e.done) E.push({ salg: { id, navn: s.name, k: s.buy, n: sum(s.k), t: s.fill }, title: `KJØPT: ${s.name}`, url: link(id), color: 0x5aa9e6, description: `${N(e.n)} stk er kjøpt. Legg dem ut for ${N(s.target)}. Prisen er nå ${N(hi)}.` });
    } else {
      s.s = tell(s.s, e); const sold = sum(s.s), got = Math.max(sum(s.k), sold);
      if (e.done && sold >= got) {
        const price = Math.min(s.target, Math.max(hi, s.buy)), p = (net(price, s.name) - s.buy) * sold;
        st.log.unshift({ id, name: s.name, t: s.t, end: e.t, buy: s.buy, sell: price, profit: p, how: "ekte" }); st.sig.splice(st.sig.indexOf(s), 1); st.cool[id] = now;
        const next = items.filter(x => !x.over && ["kjop", "billig"].includes(x.status) && x.id !== id && x.roi > .01 && x.profit > 0 && x.ok && !st.sig.some(q => q.id === x.id)).sort((a, b) => b.profit - a.profit)[0];
        if (next) st.tips.push({ id: next.id, name: next.name, t: now, buy: next.lo, target: next.target, qty: next.qty });
        E.push({ title: `SOLGT: ${s.name}`, url: link(id), color: 0x5fbf77, description: `${N(sold)} stk solgt, anslått ${g(p)} etter skatt.\nEn slot er ledig. ${next ? `Neste forslag: **${next.name}**, by ${N(next.lo)} × ${N(next.qty)} og selg for ${N(next.target)}. Mulig ${g(next.profit)}.` : "Ingen av itemene er billige nok akkurat nå."}` });
      }
    }
  }
  for (const s of st.sig.slice()) {
    if (st.phone) { // mobilen er koblet til: bare det du faktisk har kjøpt følges opp
      const o = cur.get(s.id), left = sum(s.k) - sum(s.s), drop = () => { st.sig.splice(st.sig.indexOf(s), 1); st.cool[s.id] = now; };
      if (!s.k) { if (now - s.t > 1.5 * DAY) drop(); continue; }
      if (now - s.t > 21 * DAY) { drop(); continue; }
      if (!o?.lo) continue;
      // senk målet når markedet faller, men aldri under det som går i pluss etter skatt
      s.target = Math.min(s.target, Math.max(o.target || 0, Math.ceil(Math.min(s.buy / .98, s.buy + 5e6) * 1.003)));
      if (!s.told && now > s.fill + 300 && o.hi >= s.target) { s.told = 1; E.push({ salg: { id: s.id, navn: s.name, k: s.buy, n: left, t: s.fill }, title: `SELG: ${s.name}`, url: link(s.id), color: 0x5fbf77, description: `Målprisen er nådd. Selg ${N(left)} stk for ${N(s.target)} eller mer (nå ${N(o.hi)}).` }); }
      else if (!s.late && !s.told && now - s.fill > 4 * DAY) { s.late = 1; E.push({ salg: { id: s.id, navn: s.name, k: s.buy, n: left, t: s.fill }, title: `VURDER SALG: ${s.name}`, url: link(s.id), color: 0xe08a4a, description: `Du har hatt ${N(left)} stk i 4 dager uten at målprisen ble nådd. Selger du nå for ${N(o.lo)}, blir resultatet anslagsvis ${g((net(o.lo, s.name) - s.buy) * left)}.` }); }
      continue;
    }
    const o = cur.get(s.id), name = byId.get(s.id)?.name || s.name; if (!o || !o.lo) { if (now - s.t > 5 * DAY) st.sig.splice(st.sig.indexOf(s), 1); continue; }
    if (!s.fill && (o.lo <= s.buy && now > s.t + 300 || o.H.some(x => x.t > s.t && x.lo && x.lo <= s.buy))) s.fill = now;
    const end = (price, how) => { const p = net(price, name) - s.buy; st.log.unshift({ id: s.id, name, t: s.t, end: now, buy: s.buy, sell: price, profit: p * s.qty, how }); st.sig.splice(st.sig.indexOf(s), 1); st.cool[s.id] = now; return p * s.qty; };
    if (s.fill && now > s.fill + 300 && o.hi >= s.target) { const p = end(s.target, "mål"); E.push({ title: `SELG: ${name}`, url: link(s.id), color: 0x5fbf77, description: `Målprisen er nådd. Selg for ${N(s.target)} eller mer (nå ${N(o.hi)}).\n${g(p)} etter skatt hvis du kjøpte ${N(s.qty)} for ${N(s.buy)}.` }); }
    else if (!s.fill && now - s.t > DAY) { st.sig.splice(st.sig.indexOf(s), 1); st.cool[s.id] = now; }
    else if (s.fill && now - s.t > 4 * DAY) { const p = end(o.lo, "tid"); E.push({ title: `VURDER SALG: ${name}`, url: link(s.id), color: 0xe08a4a, description: `4 dager har gått uten at målprisen ble nådd. Selger du nå for ${N(o.lo)}, blir resultatet ${g(p)}.` }); }
  }
  const buys = items.filter(o => o.status === "kjop" && !st.sig.some(s => s.id === o.id) && now - (st.cool[o.id] || 0) > 12 * HR).sort((a, b) => b.profit - a.profit).slice(0, 5);
  for (const o of buys) E.push({ ...buyMsg(o), salg: { id: o.id, navn: o.name, k: o.lo, n: o.qty, t: now } });
  let lag = [], lv = []; st.lag ||= {};
  try { lag = await creation(latest, byId, now, get); lv = lagVarsler(lag, st.lag, now); } catch (e) { console.error("Creation:", e.message); }
  let sent = true; for (let i = 0; i < E.length; i += 10) sent = await discord(pakk(E.slice(i, i + 10))) && sent;
  if (sent) for (const o of buys) st.sig.push({ id: o.id, name: o.name, t: now, buy: o.lo, target: o.target, qty: o.qty });
  // egen melding, så en feil her aldri stopper de vanlige varslene
  if (lv.length && await discord({ embeds: lv.map(v => lagMsg(v.o, v.ny, st.lag[v.o.navn]?.ferdig)) })) for (const { o } of lv) { const m = st.lag[o.navn]; st.lag[o.navn] = { t: m?.t || now, sist: now, n: (m?.n || 0) + 1, ferdig: m?.ferdig || [], bud: Object.fromEntries(o.mats.map(x => [x.id, x.bud])) }; }
  const nn = await nyheter(st, map, ids, now);
  if (!st.hello) st.hello = await discord({ content: `Boten er koblet til og følger ${ids.length} items. Kjøpsvarsler starter når den har hentet to uker med historikk, som regel innen en time.\n${ids.map(i => byId.get(i).name).join(", ")}`.slice(0, 1950) });
  const lz = oslo(now);
  if (VALG.kveldsoversikt != null && lz.h >= VALG.kveldsoversikt && st.digest !== lz.d) {
    const c = items.filter(o => !o.over && ["kjop", "billig", "vent"].includes(o.status) && o.pct <= .4 && o.roi > .01 && o.ok).sort((a, b) => b.profit - a.profit).slice(0, 6);
    if (items.some(o => o.status !== "data") && await discord({ embeds: [{ title: "Bud å legge inn i kveld", color: 0xf0c04a, description: c.length ? c.map(o => `**${o.name}**: by ${N(o.lo)} × ${N(o.qty)}, selg for ${N(o.target)}. Mulig ${g(o.profit)}.`).join("\n") : "Ingen av itemene er billige nok i kveld." }] })) { st.digest = lz.d; for (const o of c) if (!st.sig.some(s => s.id === o.id)) { st.tips = st.tips.filter(x => x.id !== o.id); st.tips.push({ id: o.id, name: o.name, t: now, buy: o.lo, target: o.target, qty: o.qty }); } }
  }
  st.log = st.log.slice(0, 100);
  fs.mkdirSync(dir, { recursive: true });
  const wr = (f, d) => fs.writeFileSync(`${dir}/${f}`, JSON.stringify(d));
  wr("hist.json", hist); wr("state.json", st);
  wr("vakt.json", { t: now,
    buy: items.filter(o => o.buyAt > 0 && !st.sig.some(s => s.id === o.id) && now - (st.cool[o.id] || 0) > 12 * HR).map(o => [o.id, o.buyAt, o.ref]),
    sell: st.sig.filter(s => !s.told && (st.phone ? s.k : s.fill)).map(s => [s.id, s.target]) });
  wr("data.json", { t: now, phone: !!st.phone, left, open: st.sig, log: st.log, miss, creation: lag, items: items.map(({ H, ...o }) => ({ ...o, icon: byId.get(o.id).icon })) });
  console.log(`${ids.length} items, ${n} timer hentet, ${left} gjenstår, ${E.length + lv.length} varsler, ${lag.length} creation-flips, ${nn} nyheter`);
  return { items, E, left };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv[2] || "ut");
