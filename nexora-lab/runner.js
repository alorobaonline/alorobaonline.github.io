// NEXORA LAB على سيرفرات GitHub: بيحمّل شموع بايننس الحقيقية من الأرشيف العام (data.binance.vision)
// وبيشغّل نفس محرك المنصة بالضبط (من nexora/index.html و nexora/lab.html)، وبيكتب النتائج بـ nexora-lab/results/
const fs = require("fs"), path = require("path"), vm = require("vm"), crypto = require("crypto"), { execSync } = require("child_process");
const ROOT = path.resolve(__dirname, ".."), DATA = process.env.NEXORA_DATA || path.join(require("os").homedir(), ".nexora-data");
fs.mkdirSync(DATA, { recursive: true });
const M15 = 900000, H4 = 16*M15, DAY = 864e5;

// ---------- المحرك ----------
const grab = (file, id) => { const h = fs.readFileSync(path.join(ROOT, file), "utf8"); const m = h.match(new RegExp(`<script id="${id}">([\\s\\S]*?)</script>`)); if (!m) throw new Error("no " + id); return m[1]; };
const ctx = vm.createContext({ console, Math, Date, Map, Set, WeakMap, Array, Object, Number, String, JSON, Infinity, NaN, isFinite, parseFloat, Float64Array });
vm.runInContext(grab("nexora/index.html", "engine") + "\n" + grab("nexora/lab.html", "lab") +
  "\n;globalThis.E={STRATS,setBtcRef,makeInd,evaluate,money,statsOf,verdictOf,periodOf,periodDays,split3,portfolio,costSet,LAB_START,LAB_END,LAB_SPLIT,PERIODS};", ctx);
const E = ctx.E;

// ---------- البيانات ----------
async function dl(url, file, noRetry404 = false) {
  if (fs.existsSync(file)) return true;
  if (fs.existsSync(file + ".404")) return false;   // ملف مش موجود بالأرشيف (عملة لسا ما نزلت وقتها) — لا تعيد تسأل
  for (let k = 0; k < 4; k++) {
    try { const r = await fetch(url); if (r.status === 404) { if (noRetry404) fs.writeFileSync(file + ".404", ""); return false; } if (r.ok) { fs.writeFileSync(file, Buffer.from(await r.arrayBuffer())); return true; } } catch (e) {}
    await new Promise(z => setTimeout(z, 1500*(k+1)));
  }
  throw new Error("download failed " + url);
}
function readZipCsv(file) { return execSync(`unzip -p "${file}"`, { maxBuffer: 1 << 30 }).toString().split("\n").filter(l => l && /^\d/.test(l)).map(l => l.split(",")); }
function months(from, to) { const out = []; const d = new Date(from); d.setUTCDate(1); d.setUTCHours(0, 0, 0, 0); while (d.getTime() < to) { out.push(d.toISOString().slice(0, 7)); d.setUTCMonth(d.getUTCMonth() + 1); } return out; }
async function klines(sym, iv, fromTs = null) {
  const now = Date.now(), thisMonth = new Date().toISOString().slice(0, 7), rows = new Map();
  const lastMonth = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  const dir = path.join(DATA, iv, sym); fs.mkdirSync(dir, { recursive: true });
  let listed = true;   // من الأحدث للأقدم: أول شهر قديم مش موجود = العملة لسا ما كانت نازلة → ما في داعي نسأل عن اللي قبله
  for (const m of months(fromTs !== null ? fromTs : E.LAB_START - 40*DAY, now).reverse()) {
    if (m === thisMonth) continue;
    if (!listed) break;
    const f = path.join(dir, `${m}.zip`);
    let ok = await dl(`https://data.binance.vision/data/futures/um/monthly/klines/${sym}/${iv}/${sym}-${iv}-${m}.zip`, f, m < lastMonth);
    if (!ok && m < lastMonth) {   // شهر قديم مش بالأرشيف = العملة كانت لسا مش نازلة: بس أيام آخر الشهر (يمكن نزلت فيه)
      listed = false;
      for (let d = 20; d <= 31; d++) { const ds = `${m}-${String(d).padStart(2, "0")}`; if (new Date(ds + "T00:00:00Z").toISOString().slice(0, 7) !== m) break;
        const fd = path.join(dir, `${ds}.zip`);
        if (await dl(`https://data.binance.vision/data/futures/um/daily/klines/${sym}/${iv}/${sym}-${iv}-${ds}.zip`, fd, true)) for (const r of readZipCsv(fd)) rows.set(+r[0], r); }
      continue;
    }
    if (!ok) {   // الشهر الماضي ممكن لسا ما انرفع: خذه يوم يوم
      const [y, mo] = m.split("-").map(Number), days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      for (let d = 1; d <= days; d++) { const ds = `${m}-${String(d).padStart(2, "0")}`, fd = path.join(dir, `${ds}.zip`);
        if (await dl(`https://data.binance.vision/data/futures/um/daily/klines/${sym}/${iv}/${sym}-${iv}-${ds}.zip`, fd)) for (const r of readZipCsv(fd)) rows.set(+r[0], r); }
      continue;
    }
    for (const r of readZipCsv(f)) rows.set(+r[0], r);
  }
  const start = new Date(); start.setUTCDate(1); start.setUTCHours(0, 0, 0, 0);
  for (let t = start.getTime(); t < now - DAY; t += DAY) {
    const ds = new Date(t).toISOString().slice(0, 10), fd = path.join(dir, `${ds}.zip`);
    if (await dl(`https://data.binance.vision/data/futures/um/daily/klines/${sym}/${iv}/${sym}-${iv}-${ds}.zip`, fd)) for (const r of readZipCsv(fd)) rows.set(+r[0], r);
  }
  return rows;
}
async function funding(sym) {
  const out = [], dir = path.join(DATA, "funding", sym); fs.mkdirSync(dir, { recursive: true });
  const thisMonth = new Date().toISOString().slice(0, 7);
  const lastM = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  for (const m of months(E.LAB_START, Date.now()).reverse()) { if (m === thisMonth) continue;
    const f = path.join(dir, `${m}.zip`);
    if (await dl(`https://data.binance.vision/data/futures/um/monthly/fundingRate/${sym}/${sym}-fundingRate-${m}.zip`, f, m < lastM))
      for (const r of readZipCsv(f)) out.push({ t: +r[0], rate: +r[2], mark: 0 });
    else if (m < lastM) break; }
  return out.sort((a, b) => a.t - b.t);
}
// 03/12: phaseH = إزاحة بداية شموع الـ4س بالساعات (0..3) — فحص «هل الميزة حظ توقيت الشمعة؟». الافتراضي 0 = نفس السابق بالضبط.
function buildD(rows, phaseH = 0) {
  const keys = [...rows.keys()].sort((a, b) => a - b); if (!keys.length) return null;
  const t0 = Math.ceil(Math.max(keys[0], E.LAB_START) / H4) * H4 + phaseH*4*M15;
  let n = Math.floor((keys[keys.length-1] - t0)/M15) + 1; n -= n % 16;
  if (n < 16*60) return null;
  const D = { t0, o: [], h: [], l: [], c: [], v: [] }; let prev = null;
  for (let i = 0; i < n; i++) { const r = rows.get(t0 + i*M15);
    if (r) { const o = +r[1], c = +r[4]; D.o.push(o); D.h.push(Math.max(+r[2], o, c)); D.l.push(Math.min(+r[3], o, c)); D.c.push(c); D.v.push(+r[5]); prev = c; }
    else { const p = prev ?? +rows.get(keys.find(x => x > t0 + i*M15))[1]; D.o.push(p); D.h.push(p); D.l.push(p); D.c.push(p); D.v.push(0); } }
  return D;
}
const fixF = (F, D) => F.map(f => f.mark ? f : { ...f, mark: D.c[Math.min(D.c.length-1, Math.max(0, Math.floor((f.t - D.t0)/M15)))] });

// ---------- تحميل كل العملات وحساب الصفقات الخام ----------
function buildM5(rows, D) {   // شموع 5 دقايق (مع الفوليوم) على نفس بداية ونهاية الـ15 دقيقة
  const n = D.c.length*3, M5 = 300000, m = { t0: D.t0, o: new Array(n), h: new Array(n), l: new Array(n), c: new Array(n), v: new Array(n) }; let prev = D.o[0];
  for (let i = 0; i < n; i++) { const r = rows.get(D.t0 + i*M5);
    if (r) { const o = +r[1], c = +r[4]; m.o[i] = o; m.h[i] = Math.max(+r[2], o, c); m.l[i] = Math.min(+r[3], o, c); m.c[i] = c; m.v[i] = +r[5]; prev = c; }
    else { m.o[i] = m.h[i] = m.l[i] = m.c[i] = prev; m.v[i] = 0; } }
  return m;
}
let BTC15REF = null;
async function universe(coins, strats, withM5, phaseH = 0) {
  const per = {};
  { const q = [...coins]; await Promise.all(Array.from({ length: 8 }, async () => { while (q.length) { const sym = q.shift();   // تنزيل مسبق 8 عملات مع بعض (الكاش على القرص)
      try { await klines(sym, "15m"); if (withM5) await klines(sym, "5m"); await funding(sym); } catch (e) { console.log("prefetch fail", sym, e.message); } } })); }
  if (strats.some(s => s.btcF || s.rsF)) { E.setBtcRef(buildD(await klines("BTCUSDT", "15m"))); console.log("BTC filter ref loaded"); }
  BTC15REF = null; if (strats.some(s => /دايفرجنس|سحب سيولة/.test(s.name))) { const B = buildD(await klines("BTCUSDT", "15m")); BTC15REF = { t0: B.t0, l: B.l, h: B.h, c: B.c, o: B.o }; console.log("BTC15 ref loaded"); }
  for (const sym of coins) {
    const rows = await klines(sym, "15m"), D = buildD(rows, phaseH); if (!D) { console.log("skip", sym); continue; }
    if (withM5) D.m5 = buildM5(await klines(sym, "5m"), D);
    const F = fixF(await funding(sym), D), inds = { 1: E.makeInd(D, 1), 4: E.makeInd(D, 4), 16: E.makeInd(D, 16) };
    for (const sp of strats) if (sp.mult && !inds[sp.mult]) inds[sp.mult] = E.makeInd(D, sp.mult);
    if (BTC15REF) D.btc15 = BTC15REF;   // 26/11: شموع BTC 15د (فلتر قاع/قمة BTC للدايفرجنس وسحب السيولة)
    D.sym = sym;   // لاستراتيجيات محصورة بعملات معينة
    D.fund = F;   // للاستراتيجيات اللي بتستعمل التمويل كفلتر (بس التمويل اللي صار قبل وقت الإشارة)   // فريمات تانية (6 ساعات = 24، 8 ساعات = 32)
    const raw = {}; for (const sp of strats) raw[sp.name] = E.evaluate(D, inds, sp, D.t0).filter(t => !t.open);
    D.m5 = null;   // توفير ذاكرة
    per[sym] = { D, F, raw, I4: inds[4], I16: inds[16] };   // 19/11: ترند العملة (ساعة/4س) لفحص «السوق كله نازل» console.log(sym, D.c.length, "bars", new Date(D.t0 + D.c.length*M15).toISOString());
  }
  return per;
}
const f2 = x => (x >= 0 ? "+" : "") + x.toFixed(2);
const pfS = x => x >= 99 ? "inf" : x.toFixed(2);
const sP = s => `n=${s.n} ${f2(s.usd)}$ PF${pfS(s.pf)} win${s.win.toFixed(0)}% gross/t${f2(s.gross)}$ t${s.t.toFixed(1)} DD${s.dd.toFixed(0)}$`;
const Pmain = (job) => ({ notional: job.notional || 200, maker: 0.0002, taker: 0.0005, slip: 0.0001, makerEntry: false });

function flatOf(per, name, P, rank) { return Object.keys(per).flatMap(sym => per[sym].raw[name].map(t => ({ ...E.money(t, per[sym].D, P, per[sym].F, 0), sym, name, rank: rank[sym] }))); }

// ---------- نوع 1: استراتيجيات على عدة عملات (تدريب/اختبار/جديدة + كل ربع) ----------
let LAST_SUM = null;
function jobMulti(job, per, coins) {
  const SUM = []; LAST_SUM = SUM;
  const P = Pmain(job), rank = Object.fromEntries(coins.map((c, i) => [c, i])), now = Math.max(...Object.values(per).map(x => x.D.t0 + x.D.c.length*M15));
  const days = E.periodDays(now), lines = [];
  const TAKEN = {};
  for (const name of job.strategies) {
    const { taken } = E.portfolio(flatOf(per, name, P, rank), job.slots || 10); TAKEN[name] = taken;
    const b = [[], [], []]; for (const t of taken) b[E.periodOf(t.eTs)].push(t);
    const s = b.map((x, i) => E.statsOf(x, days[i], P.notional));
    const q = new Map(); for (const t of taken) { const d = new Date(t.eTs), k = `${d.getUTCFullYear()}Q${Math.floor(d.getUTCMonth()/3)+1}`; const o = q.get(k) || { n: 0, net: 0, L: 0, S: 0 }; o.n++; o.net += t.net; if (t.d === 1) o.L += t.net; else o.S += t.net; q.set(k, o); }
    const qs = [...q.entries()].sort();
    const coinsAll = Object.keys(per).filter(sym => { const raw = per[sym].raw[name]; const bb = [[], [], []]; for (const t of raw) { const m = E.money(t, per[sym].D, P, per[sym].F, 0); bb[E.periodOf(m.eTs)].push(m); } return bb.every(x => x.reduce((a, t) => a + t.net, 0) > 0); }).length;
    const PM = { ...P, makerEntry: true }, tm = E.portfolio(flatOf(per, name, PM, rank), job.slots || 10).taken, bm = [[], [], []];
    for (const t of tm) bm[E.periodOf(t.eTs)].push(t);
    const sm = bm.map((x, i) => E.statsOf(x, days[i], P.notional));
    if (job.coinPick) {   // اختيار العملات من فترة التدريب بس، وبعدين منشوف شو عملت هالعملات بالاختبار والجديدة
      for (const rule of job.coinPick) {
        const picked = Object.keys(per).filter(sym => { const tr = taken.filter(t => t.sym === sym && E.periodOf(t.eTs) === 0);
          if (tr.length < rule.minN) return false; let gp = 0, gl = 0; for (const t of tr) { if (t.net > 0) gp += t.net; else gl -= t.net; } return (gl ? gp/gl : 99) >= rule.pf; });
        const ps = new Set(picked), rest = Object.keys(per).filter(x => !ps.has(x));
        const st = set => { const b = [[], [], []]; for (const t of taken) if (set.has(t.sym)) b[E.periodOf(t.eTs)].push(t); return b.map((x, i) => E.statsOf(x, days[i], P.notional)); };
        const a = st(ps), o = st(new Set(rest));
        lines.push(`coin-pick (train n>=${rule.minN}, PF>=${rule.pf}) -> ${picked.length} coins [${picked.join(",")}]`,
          "  picked: " + E.PERIODS.map((p, i) => `${p}: ${sP(a[i])}`).join(" | "),
          "  others: " + E.PERIODS.map((p, i) => `${p}: ${sP(o[i])}`).join(" | "));
      }
    }
    SUM.push({ name, s, sm, v: E.verdictOf(s), vm: E.verdictOf(sm), coins: coinsAll, nc: Object.keys(per).length, q: qs.length ? [qs.filter(([, o]) => o.net > 0).length, qs.length] : null });
    lines.push(`## ${name} | ${E.verdictOf(s)} (maker-entry ${E.verdictOf(sm)}) | coins+all3 ${coinsAll}/${Object.keys(per).length}`,
      E.PERIODS.map((p, i) => `${p}: ${sP(s[i])}`).join(" | "),
      "maker-entry: " + E.PERIODS.map((p, i) => `${p}: ${sP(sm[i])}`).join(" | "),
      `quarters ${qs.filter(([, o]) => o.net > 0).length}/${qs.length}: ` + qs.map(([k, o]) => `${k} n${o.n} ${f2(o.net)} (L${f2(o.L)}/S${f2(o.S)})`).join(" | "), "");
    if (job.byCoin) {   // كل عملة لحال (بدون حد الـslots — العملة لوحدها)
      const rows = Object.keys(per).map(sym => {
        const tr = per[sym].raw[name].map(t => E.money(t, per[sym].D, P, per[sym].F, 0)), b = [[], [], []];
        for (const t of tr) b[E.periodOf(t.eTs)].push(t);
        const st = b.map((x, i) => E.statsOf(x, days[i], P.notional)), all = E.statsOf(tr, days[0] + days[1] + days[2], P.notional);
        return { sym, st, all };
      }).sort((a, z) => z.all.usd - a.all.usd);
      const c = x => x.n ? `n${x.n} ${f2(x.usd)}$ PF${pfS(x.pf)} w${x.win.toFixed(0)}%` : "—";
      lines.push(`### ${name} — كل عملة لحال (مرتبة حسب المجموع)`);
      for (const r of rows) lines.push(`${r.sym.padEnd(14)} | المجموع ${c(r.all)} | تدريب ${c(r.st[0])} | اختبار ${c(r.st[1])} | جديدة ${c(r.st[2])}`);
      const pos = rows.filter(r => r.all.usd > 0).length, p3 = rows.filter(r => r.st.every(x => x.n && x.usd > 0)).length;
      lines.push(`رابحة بالمجموع: ${pos}/${rows.length} | رابحة بالفترات الثلاث: ${p3}/${rows.length}`, "");
    }
  }
  if (job.corrWith && TAKEN[job.corrWith]) {   // ارتباط شهري مع استراتيجية أساسية + النتيجة لما يشتغلوا مع بعض (حسابين جنب بعض)
    const mon = tr => { const m = new Map(); for (const t of tr) { const d = new Date(t.xTs), k = d.getUTCFullYear()*12 + d.getUTCMonth(); m.set(k, (m.get(k) || 0) + t.net); } return m; };
    const base = TAKEN[job.corrWith], mb = mon(base);
    const byX = tr => [...tr].sort((a, z) => a.xTs - z.xTs);
    const stP = tr => { const b = [[], [], []]; for (const t of byX(tr)) b[E.periodOf(t.eTs)].push(t); return b.map((x, i) => E.statsOf(x, days[i], P.notional)); };
    lines.push(`# ارتباط مع: ${job.corrWith} (أرباح شهرية) + لما يشتغلوا مع بعض`);
    const sb = stP(base); lines.push(`لحالها: ` + E.PERIODS.map((p, i) => `${p}: ${sP(sb[i])}`).join(" | "));
    for (const name of job.strategies) { if (name === job.corrWith) continue;
      const mo = mon(TAKEN[name]), ks = [...new Set([...mb.keys(), ...mo.keys()])].sort((a, b) => a - b);
      const x = ks.map(k => mb.get(k) || 0), y = ks.map(k => mo.get(k) || 0), mx = x.reduce((a, b) => a + b, 0)/x.length, my = y.reduce((a, b) => a + b, 0)/y.length;
      let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < x.length; i++) { sxy += (x[i]-mx)*(y[i]-my); sxx += (x[i]-mx)**2; syy += (y[i]-my)**2; }
      const corr = sxx && syy ? sxy/Math.sqrt(sxx*syy) : 0;
      const baseBad = ks.filter((k, i) => x[i] < 0), helped = baseBad.filter(k => (mo.get(k) || 0) > 0).length;
      const both = stP(base.concat(TAKEN[name]));
      lines.push(`${name}: ارتباط شهري ${corr.toFixed(2)} | بالشهور اللي ${job.corrWith} خسرت فيها (${baseBad.length}) هاي ربحت بـ${helped}`,
        `  مع بعض: ` + E.PERIODS.map((p, i) => `${p}: ${sP(both[i])}`).join(" | "));
    }
    lines.push("");
  }
  if (job.portGroups) {   // محافظ معرّفة قبل التشغيل: كل استراتيجية بحسابها (slots لحالها)، منجمع الصفقات ومنحسب PF و DD المشترك
    const stG = tr => { const b = [[], [], []]; for (const t of [...tr].sort((a, z) => a.xTs - z.xTs)) b[E.periodOf(t.eTs)].push(t); return b.map((x, i) => E.statsOf(x, days[i], P.notional)); };
    const rd = s => s.dd > 0 ? (s.usd/s.dd).toFixed(2) : "-";
    lines.push("# محافظ (حسابات منفصلة، مجموعة قبل التشغيل) — ربح/DD لكل فترة");
    for (const g of job.portGroups) { if (!g.every(n => TAKEN[n])) { lines.push(`(missing) ${g.join(" + ")}`); continue; }
      const s = stG(g.flatMap(n => TAKEN[n]));
      lines.push(`${g.join(" + ")} | ${E.verdictOf(s)} | ربح/DD ${s.map(rd).join(" / ")}`, "  " + E.PERIODS.map((p, i) => `${p}: ${sP(s[i])}`).join(" | ")); }
    lines.push("");
  }
  if (job.variants || job.select) {   // اختيار صادق: الأفضل بالتدريب بس، وبعدين منشوف اختباره وجديده
    const C = job.selectOnly ? SUM.filter(x => job.selectOnly.includes(x.name)) : SUM;
    const ok = C.filter(x => x.s[0].n >= 100).sort((a, b) => b.s[0].usd - a.s[0].usd);
    const okm = C.filter(x => x.sm[0].n >= 100).sort((a, b) => b.sm[0].usd - a.sm[0].usd);
    const show = (tag, x, k) => `${tag}: ${x.name} | ` + E.PERIODS.map((p, i) => `${p}: ${sP(x[k][i])}`).join(" | ");
    lines.unshift("# SELECTION (chosen on TRAIN only)", ok[0] ? show("best-train taker", ok[0], "s") : "none", okm[0] ? show("best-train maker", okm[0], "sm") : "none",
      "# all variants by train net (taker): " + ok.map(x => `${x.name} ${f2(x.s[0].usd)}/${f2(x.s[1].usd)}/${f2(x.s[2].usd)}`).join(" ; "), "");
  }
  return lines.join("\n");
}

// ---------- 19/11: «السوق كله نازل» (breadth) — نسبة العملات النازلة بآخر X ساعة قبل الدخول (شموع مسكّرة بس) ----------
// job.breadth = { lookbacks: [8, 16], thr: [0.7, 0.8] } · بيعمل لكل استراتيجية: «| ترند» (قوانين المرآة) و «| ترند + سوق»
// قوانين المرآة (18/11): لونج والعملة طالعة على الساعة ← لا · شورت والعملة طالعة على 4 ساعات ← لا · Range لازم مع ترند 4 ساعات

// 26/11: الاستراتيجيات الجماعية (زي المنصة): دايفرجنس 10+ و سحب سيولة شورت CISD 5+ — العدّ على كل عملات الفحص بنفس الشمعة
function applyDerive(job, per) {
  const g = n => vm.runInContext(`typeof ${n} === "undefined" ? null : ${n}`, ctx), names = [];
  const syms = Object.keys(per), all = [];
  const R = [[g("DIV_RAW"), g("DIVR_NAME"), 10, "div"], [g("SWPS_RAW"), g("SWPS_NAME"), 5, "swp"], [g("SWPS30_RAW"), g("SWPS30_NAME"), 10, "swp"]];
  for (const [RAWN, NM, MIN, kind] of R) { if (!RAWN || !NM || !(job.derive || []).includes(NM)) continue; names.push(NM);
    const raw = []; for (const s of syms) for (const t of (per[s].raw[RAWN] || [])) raw.push({ t, s, eTs: per[s].D.t0 + t.e*M15, xTs: per[s].D.t0 + t.x*M15 });
    const key = r => kind === "div" ? r.eTs + "|" + r.t.d : String(r.t.sig);
    const cnt = new Map(); for (const r of raw) { if (kind === "swp" && r.t.nofill) continue; cnt.set(key(r), (cnt.get(key(r)) || 0) + 1); }
    const by = new Map(); for (const r of raw) { const t = r.t;
      if (kind === "swp" && (t.nofill || t.btcLow !== false)) continue;
      if (kind === "div" && t.d === 1 && t.btcLow !== false) continue;
      if ((cnt.get(key(r)) || 0) < MIN) continue; (by.get(r.s) || by.set(r.s, []).get(r.s)).push(r); }
    for (const s of syms) per[s].raw[NM] = [];
    for (const [s, a] of by) { let busy = -Infinity;
      for (const r of a.sort((x, y) => kind === "div" ? x.eTs - y.eTs : x.t.sig - y.t.sig)) {
        if (kind === "div" ? r.eTs <= busy : r.t.sig < busy) continue;
        per[s].raw[NM].push({ ...r.t, name: NM }); busy = kind === "div" ? r.xTs : r.xTs - M15; } } }
  return names;
}
function applyBreadth(job, per) {
  const syms = Object.keys(per), cfg = job.breadth, BR = {};
  const t0 = Math.min(...syms.map(s => per[s].D.t0)), t1 = Math.max(...syms.map(s => per[s].D.t0 + per[s].D.c.length*M15)), N = Math.round((t1 - t0)/M15) + 1;
  for (const lb of cfg.lookbacks) { const dn = new Float32Array(N), tot = new Float32Array(N);
    for (const s of syms) { const D = per[s].D, off = Math.round((D.t0 - t0)/M15);
      for (let i = lb; i < D.c.length; i++) { const g = off + i + 1; if (g >= N) break; tot[g]++; if (D.c[i] < D.c[i - lb]) dn[g]++; } }   // g = وقت الدخول بعد ما الشمعة i سكّرت
    BR[lb] = { dn, tot }; }
  const brAt = (lb, ts) => { const g = Math.round((ts - t0)/M15), b = BR[lb]; return g >= 0 && g < N && b.tot[g] >= 20 ? b.dn[g]/b.tot[g] : null; };
  const trendOf = (I, m, i) => { const k = Math.floor((i + 1)/m) - 1; return k >= 50 && k < I.n && I.ema50[k] != null ? (I.C[k] > I.ema50[k] ? 1 : -1) : 0; };
  if (cfg.buckets) {   // 19/11: تقرير بس — كل استراتيجية مقسومة حسب الاتجاه × حالة السوق (نسبة العملات النازلة بآخر lb شمعة)
    const lb = cfg.buckets.lb, [c1, c2] = cfg.buckets.cuts, lab = b => b < c1 ? "سوق طالع" : b < c2 ? "سوق مختلط" : "سوق نازل", out = [];
    for (const name of job.strategies) for (const d of [1, -1]) for (const m of ["سوق طالع", "سوق مختلط", "سوق نازل"]) out.push(`${name} ⟨${d === 1 ? "لونج" : "شورت"} · ${m}⟩`);
    for (const s of syms) { const P = per[s], D = P.D;
      for (const name of job.strategies) for (const t of (P.raw[name] || [])) { const b = brAt(lb, D.t0 + t.e*M15); if (b === null) continue;
        const k = `${name} ⟨${t.d === 1 ? "لونج" : "شورت"} · ${lab(b)}⟩`; (P.raw[k] = P.raw[k] || []).push(t); }
      for (const k of out) P.raw[k] = P.raw[k] || []; }
    return out.filter(k => syms.some(s => per[s].raw[k].length));
  }
  const names = [], combo = job.combo ? job.combo.name : null, tags = ["", " | ترند"];
  for (const lb of cfg.lookbacks) for (const th of cfg.thr) tags.push(` | ترند + لونج لا إذا ${Math.round(th*100)}%+ نازلة ${lb/4}س`);
  for (const name of job.strategies) for (const tag of tags) names.push(name + tag);
  const stats = {};
  for (const s of syms) { const P = per[s], D = P.D;
    for (const name of job.strategies) { const raw = P.raw[name] || [];
      const tr = raw.filter(t => { const i = t.e - 1, c1 = trendOf(P.I4, 4, i), c4 = trendOf(P.I16, 16, i);
        if (t.d === 1 && c1 === 1) return false; if (t.d === -1 && c4 === 1) return false; if (/^Range/.test(name) && c4 !== t.d) return false; return true; });
      P.raw[name + " | ترند"] = tr;
      for (const lb of cfg.lookbacks) for (const th of cfg.thr) {
        P.raw[name + ` | ترند + لونج لا إذا ${Math.round(th*100)}%+ نازلة ${lb/4}س`] = tr.filter(t => { if (t.d !== 1) return true; const b = brAt(lb, D.t0 + t.e*M15); const k = `${lb}|${th}`; stats[k] = stats[k] || [0, 0]; stats[k][1]++; if (b !== null && b >= th) { stats[k][0]++; return false; } return true; }); }
    }
    if (combo) for (const tag of tags) {   // كل الحقيقي مع بعض: صفقة وحدة لكل عملة (زي المرآة)، والأولوية حسب ترتيب القائمة
      const all = job.strategies.flatMap((n, r) => (P.raw[n + tag] || []).map(t => ({ t, r }))).sort((a, b) => a.t.e - b.t.e || a.r - b.r);
      const out = []; let busy = -1; for (const { t } of all) { if (t.e <= busy) continue; out.push(t); busy = t.x; } P.raw[combo + tag] = out; }
  }
  if (combo) for (const tag of tags) names.push(combo + tag);
  console.log("breadth: blocked longs", JSON.stringify(stats));
  return names;
}


// ---------- 25/11: فلاتر بعد التقييم (على مستوى السوق/العملة) — بدون تغيير بالمحرك ----------
// job.postF = [{ from, name, cluster: { ge, mode: "skip"|"only" } } | { from, name, lossCool: N }]
// cluster = عدد العملات (مع العملة نفسها) اللي عندها صفقة خام من نفس الاستراتيجية بنفس الاتجاه ونفس شمعة الدخول (معروف لحظة الدخول: كلهم سكّروا بنفس الشمعة)
// lossCool = تخطّى إشارة العملة إذا صفقتها السابقة طلعت بالوقف الأصلي (INIT_STOP) خلال آخر N شمعة 4 ساعات قبل الدخول
// ملاحظة: الصفقة المتخطّاة ما بتحرّر العملة لإشارة ثانية خلال مدتها (تقريب محافظ — عدد صفقات أقل شوي من الحقيقي)
// 01/12: eqF = { look: أيام, thr: PF, minN } — فلتر منحنى الأرباح: تخطّى صفقة إذا صفقات الاستراتيجية الأصلية (محفظة ظل بنفس الـslots وبكل العملات)
// اللي سكّرت قبل الدخول بآخر look يوم عددها ≥ minN وPF تبعها < thr. ما في نظر للمستقبل: بس صفقات سكّرت (xTs ≤ وقت الدخول).
function eqKeep(job, per, f) {
  const P = Pmain(job), syms = Object.keys(per), rank = Object.fromEntries((job.coins || syms).map((c, i) => [c, i]));
  const sh = E.portfolio(flatOf(per, f.from, P, rank), job.slots || 10).taken.map(t => ({ x: t.xTs, net: t.net })).sort((a, b) => a.x - b.x);
  const L = f.eqF.look*DAY, thr = f.eqF.thr, minN = f.eqF.minN || 20; let st = { on: 0, off: 0 };
  const keep = ts => { let gp = 0, gl = 0, n = 0;
    for (let i = sh.length - 1; i >= 0; i--) { const t = sh[i]; if (t.x > ts) continue; if (t.x < ts - L) break; n++; if (t.net > 0) gp += t.net; else gl -= t.net; }
    const ok = n < minN || (gl ? gp/gl : 99) >= thr; st[ok ? "on" : "off"]++; return ok; };
  return { keep, st };
}
// 02/12: major = { days: N, mode: "only"|"skip" } — «سحب سيولة كبيرة»: طرف السحب (أوطى low للونج / أعلى high للشورت بآخر 6 شمعات 4س قبل الدخول = 96 شمعة 15د،
// بيغطي شمعة السحب لأن كسر الهيكل بيصير خلال 1..5 شمعات بعده) لازم يكون أوطى من كل الـlows (أعلى من كل الـhighs) بالـN يوم اللي قبله.
// معروف لحظة الدخول (بس شموع قبل e). تاريخ ناقص = مش «كبير».
function majorSweep(D, t, days) {
  const e = t.e, w = 96, arr = t.d === 1 ? D.l : D.h, sd = t.d === 1 ? 1 : -1;
  if (e - w - days*96 < 0) return false;
  let j = e - w; for (let k = e - w; k < e; k++) if ((arr[j] - arr[k])*sd > 0) j = k;
  for (let k = j - days*96; k < j; k++) if ((arr[k] - arr[j])*sd <= 0) return false;
  return true;
}
// 04/12: btcVol = { mode: "high"|"low", lookDays: 180 } — نظام تقلب السوق: ATR14 (Wilder) لشموع BTC 4س ÷ السعر (ATR%) بآخر شمعة 4س مسكّرة قبل الدخول،
// مقارنة مع وسيط ATR% لآخر lookDays يوم (نفس الشمعة ضمنها). high = أعلى من الوسيط، low = أقل أو يساوي. بس شموع مسكّرة → ما في نظر للمستقبل.
// بيانات BTC بتنزل من 200 يوم قبل LAB_START عشان النافذة تكون جاهزة من أول صفقة. صفقة بدون تاريخ كافي = ما بتنحسب بأي من الصفين.
let BTCVOL = null;
async function loadBtcVol(lookDays, rowsIn) {
  const rows = rowsIn || await klines("BTCUSDT", "15m", E.LAB_START - 200*DAY), g = new Map();
  for (const [t, r] of rows) { const k = Math.floor(t/H4)*H4, o = +r[1], h = +r[2], l = +r[3], c = +r[4], b = g.get(k);
    if (!b) g.set(k, { t: k, o, h, l, c, ft: t, lt: t }); else { if (t < b.ft) { b.o = o; b.ft = t; } if (t > b.lt) { b.c = c; b.lt = t; } b.h = Math.max(b.h, h); b.l = Math.min(b.l, l); } }
  const B = [...g.values()].sort((a, z) => a.t - z.t), atrp = new Array(B.length).fill(null); let atr = null;
  for (let i = 1; i < B.length; i++) { const tr = Math.max(B[i].h - B[i].l, Math.abs(B[i].h - B[i-1].c), Math.abs(B[i].l - B[i-1].c));
    atr = i < 14 ? null : (atr === null ? (() => { let s = 0; for (let j = i - 13; j <= i; j++) s += Math.max(B[j].h - B[j].l, Math.abs(B[j].h - B[j-1].c), Math.abs(B[j].l - B[j-1].c)); return s/14; })() : (atr*13 + tr)/14);
    if (atr !== null) atrp[i] = atr/B[i].c; }
  const W = lookDays*6, med = new Array(B.length).fill(null);
  for (let i = 0; i < B.length; i++) { if (i - W + 1 < 0) continue; const w = []; for (let j = i - W + 1; j <= i; j++) if (atrp[j] !== null) w.push(atrp[j]);
    if (w.length < W*0.9) continue; w.sort((a, z) => a - z); med[i] = w.length % 2 ? w[(w.length-1)/2] : (w[w.length/2-1] + w[w.length/2])/2; }
  const idx = new Map(B.map((b, i) => [b.t, i]));
  BTCVOL = { lookDays, at: ts => { const k = Math.floor(ts/H4)*H4 - H4, i = idx.get(k); if (i === undefined || atrp[i] === null || med[i] === null) return null; return atrp[i] > med[i] ? "high" : "low"; } };
  console.log("btcVol loaded:", B.length, "4h bars, window", W);
}
// 05/12: volSweep = { ge: x } أو { lt: x } — فوليوم شمعة السحب: نفس شمعة طرف السحب تبع majorSweep (أوطى low للونج / أعلى high للشورت بآخر 96 شمعة 15د قبل الدخول)،
// فوليوم شمعة الـ4س اللي فيها هالطرف (مجموع 16 شمعة 15د على شبكة 4س) ÷ متوسط فوليوم آخر 20 شمعة 4س قبلها. كله قبل e → ما في نظر للمستقبل.
// شمعة ناقصة/فوليوم صفر بالمتوسط أو تاريخ ناقص = null → الصفقة ما بتنحسب بأي صف.
function sweepVolR(D, t) {
  const e = t.e, w = 96, arr = t.d === 1 ? D.l : D.h, sd = t.d === 1 ? 1 : -1;
  if (e - w < 0) return null;
  let j = e - w; for (let k = e - w; k < e; k++) if ((arr[j] - arr[k])*sd > 0) j = k;
  const bs = j - Math.round(((D.t0 + j*M15) % H4)/M15), N = 20;
  if (bs - N*16 < 0 || bs + 16 > e) return null;
  let v = 0; for (let k = bs; k < bs + 16; k++) v += D.v[k];
  let m = 0; for (let k = bs - N*16; k < bs; k++) m += D.v[k]; m /= N;
  return m > 0 && v > 0 ? v/m : null;
}
// 05/12 (2): liq = { ge: $ } أو { lt: $ } — سيولة العملة لحظة الدخول: متوسط حجم التداول اليومي بالدولار (مجموع فوليوم×إغلاق لشموع 15د) لآخر 30 يوم قبل e.
// كله قبل e → ما في نظر للمستقبل. أقل من 30 يوم تاريخ أو شموع ناقصة أكتر من 10% = null → الصفقة ما بتنحسب بأي صف.
function liqUsd(D, t) {
  const e = t.e, W = 30*96; if (e - W < 0) return null;
  let s = 0, z = 0; for (let k = e - W; k < e; k++) { if (D.v[k] > 0) s += D.v[k]*D.c[k]; else z++; }
  return z > W*0.1 ? null : s/30;
}
// 06/12: age = { ge: أيام } أو { lt: أيام } — عمر العملة على بايننس فيوتشر لحظة الدخول = وقت الدخول − أول شمعة 15د بالأرشيف.
// الأرشيف بيتحمّل من 400 يوم قبل LAB_START: إذا العملة كان إلها بيانات من وقتها → «قديمة» (عمرها ≥ 400 يوم عند أول صفقة ممكنة).
// تاريخ الإدراج معروف قبل الدخول → ما في نظر للمستقبل. كل صفقة بتنحسب بصف واحد بالزبط (ما في null).
// 14/12: oi = { lt: x } أو { ge: x } أو { has: true } — تغيّر الـOpen Interest (أرشيف بايننس اليومي futures/um/daily/metrics، لقطة كل 5 دقايق)
// خلال شمعة السحب نفسها (نفس شمعة الـ4س تبع sweepVolR: فيها طرف السحب بآخر 96 شمعة 15د قبل الدخول، ولازم تكون مسكّرة قبل e).
// oiChg = OI(آخر لقطة ≤ نهاية الشمعة − 5د) ÷ OI(آخر لقطة ≤ بدايتها) − 1، نافذة سماح 10د. ما في نظر للمستقبل (كله قبل e).
// بيانات ناقصة = null → الصفقة ما بتنحسب بأي صف (وصف «has» = المرجع العادل: S15* بس الصفقات اللي إلها بيانات OI).
const M5MS = 300000; let OIMAP = {}, POSTF_LOG = [];
function sweepBarOf(D, t) {
  const e = t.e, w = 96, arr = t.d === 1 ? D.l : D.h, sd = t.d === 1 ? 1 : -1;
  if (e - w < 0) return null;
  let j = e - w; for (let k = e - w; k < e; k++) if ((arr[j] - arr[k])*sd > 0) j = k;
  const bs = j - Math.round(((D.t0 + j*M15) % H4)/M15);
  return bs < 0 || bs + 16 > e ? null : bs;
}
const oiAt = (m, ts) => { ts = Math.floor(ts/M5MS)*M5MS; for (let k = 0; k <= 2; k++) { const v = m.get(ts - k*M5MS); if (v > 0) return v; } return null; };
function oiChg(sym, D, t) {
  const bs = sweepBarOf(D, t), m = OIMAP[sym]; if (bs === null || !m) return null;
  const a = D.t0 + bs*M15, x = oiAt(m, a), y = oiAt(m, a + H4 - M5MS);
  return x && y ? y/x - 1 : null;
}
function parseMetrics(rows, m) { for (const r of rows) { const ts = /^\d+$/.test(r[0]) ? +r[0] : Date.parse(r[0].trim().replace(" ", "T") + "Z"), v = +r[2];
  if (isFinite(ts) && v > 0) m.set(Math.round(ts/M5MS)*M5MS, v); } }
async function loadOI(per, from) {
  const need = []; let nT = 0;
  for (const s of Object.keys(per)) { const D = per[s].D, days = new Set();
    for (const t of (per[s].raw[from] || [])) { const bs = sweepBarOf(D, t); if (bs === null) continue; nT++; const a = D.t0 + bs*M15;
      days.add(new Date(a).toISOString().slice(0, 10)); days.add(new Date(a + H4 - M5MS).toISOString().slice(0, 10)); }
    for (const ds of days) need.push([s, ds]); }
  let ok = 0, miss = 0, fail = 0; const q = [...need];
  await Promise.all(Array.from({ length: 16 }, async () => { while (q.length) { const [s, ds] = q.shift(), dir = path.join(DATA, "metrics", s); fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, `${ds}.zip`);
    try { if (await dl(`https://data.binance.vision/data/futures/um/daily/metrics/${s}/${s}-metrics-${ds}.zip`, f, true)) { parseMetrics(readZipCsv(f), OIMAP[s] = OIMAP[s] || new Map()); ok++; } else miss++; }
    catch (e) { fail++; } } }));
  let has = 0; for (const s of Object.keys(per)) for (const t of (per[s].raw[from] || [])) if (oiChg(s, per[s].D, t) !== null) has++;
  const msg = `# OI (metrics): أيام مطلوبة ${need.length} | نزلت ${ok} | مش بالأرشيف ${miss} | فشل تنزيل ${fail} | صفقات المصدر مع شمعة سحب ${nT} | إلها OI ${has}`;
  console.log(msg); POSTF_LOG.push(msg);
}
let LIST_TS = {};
async function loadListing(syms) {
  const from = E.LAB_START - 400*DAY;
  for (const s of syms) { const rows = await klines(s, "15m", from); let first = Infinity; for (const k of rows.keys()) if (k < first) first = k;
    LIST_TS[s] = first <= from + DAY ? -Infinity : first; }
  console.log("listing ts:", JSON.stringify(Object.fromEntries(Object.entries(LIST_TS).map(([s, t]) => [s, isFinite(t) ? new Date(t).toISOString().slice(0, 10) : "old"]))));
}
function applyPostF(job, per) {
  const syms = Object.keys(per), names = [];
  for (const f of job.postF) {
    if (f.eqF) { const { keep, st } = eqKeep(job, per, f);   // لازم الصفقات تكون مرتبة حسب x (sh) — فحص بسيط بالـlog
      for (const s of syms) { const D = per[s].D; per[s].raw[f.name] = (per[s].raw[f.from] || []).filter(t => keep(D.t0 + t.e*M15)); }
      names.push(f.name); console.log("postF eqF", f.name, JSON.stringify(st)); continue; }
    const cnt = new Map();
    if (f.cluster) for (const s of syms) for (const t of (per[s].raw[f.from] || [])) { const k = (per[s].D.t0 + t.e*M15) + "|" + t.d; cnt.set(k, (cnt.get(k) || 0) + 1); }
    for (const s of syms) { const D = per[s].D, raw = per[s].raw[f.from] || [];
      per[s].raw[f.name] = raw.filter((t, j) => {
        if (f.cluster) { const c = cnt.get((D.t0 + t.e*M15) + "|" + t.d) || 1; return f.cluster.mode === "only" ? c >= f.cluster.ge : c < f.cluster.ge; }
        if (f.side) return t.d === f.side;   // 15/12: side = 1 لونج بس / -1 شورت بس (فصل الاتجاه، معروف لحظة الدخول)
        if (f.btcVol) { const r = BTCVOL.at(D.t0 + t.e*M15); return r !== null && r === f.btcVol.mode; }
        if (f.volSweep) { const r = sweepVolR(D, t); return r !== null && (f.volSweep.ge !== undefined ? r >= f.volSweep.ge : r < f.volSweep.lt); }
        if (f.age) { const a = (D.t0 + t.e*M15 - LIST_TS[s])/DAY; return f.age.ge !== undefined ? a >= f.age.ge : a < f.age.lt; }
        if (f.oi) { const r = oiChg(s, D, t); if (r === null) return false; return f.oi.has ? true : f.oi.ge !== undefined ? r >= f.oi.ge : r < f.oi.lt; }
        if (f.liq) { const q = liqUsd(D, t); return q !== null && (f.liq.ge !== undefined ? q >= f.liq.ge : q < f.liq.lt); }
        if (f.major) { const mj = majorSweep(D, t, f.major.days); return f.major.mode === "skip" ? !mj : mj; }
        if (f.lossCool) { const p = j > 0 ? raw[j-1] : null; return !(p && p.why === "INIT_STOP" && t.e - (p.x + 1) < f.lossCool*16); }
        return true; }); }
    names.push(f.name);
    if (f.cluster) { const h = {}; for (const c of cnt.values()) h[Math.min(c, 6)] = (h[Math.min(c, 6)] || 0) + c; console.log("postF cluster sizes (trades by cluster size, 6=6+):", f.name, JSON.stringify(h)); }
  }
  return names;
}

// ---------- 09/12: زخم مقطعي (cross-sectional) أسبوعي، محايد للسوق — فكرة جديدة ما بتلمس المحرك ----------
// job.xs = [{ name, look (أيام), K, rev, by }] · by:"fund" (11/12) = ترتيب حسب مجموع التمويل بدل العائد (rev:1 → شورت الأعلى تمويلاً) · كل اثنين 00:00 UTC: ترتيب العملات حسب عائد آخر look يوم (إغلاقات مسكّرة قبل الدخول بس)،
// لونج أعلى K وشورت أدنى K (rev = بالعكس)، دخول على فتح شمعة الاثنين، خروج على إغلاق آخر شمعة قبل الاثنين الجاي (TIME = taker + انزلاق).
// العملة لازم يكون إلها ≥ max(look,14)+1 يوم بيانات قبل الدخول وفوليوم بآخر أسبوع. إذا بياناتها خلصت بنص الأسبوع → خروج على آخر شمعة (بدون نظر للمستقبل).
// آخر أسبوع ما خلص (لكل الكون) ما بينحسب. التمويل بينحسب من money() زي أي صفقة.
const WEEK = 7*DAY;
function applyXS(job, per) {
  const syms = Object.keys(per), names = [];
  const end = Math.max(...syms.map(s => per[s].D.t0 + per[s].D.c.length*M15));
  const start = Math.min(...syms.map(s => per[s].D.t0));
  const mon0 = Math.ceil((start - 4*DAY)/WEEK)*WEEK + 4*DAY;   // الإبوك خميس → الاثنين = 4 أيام بعد مضاعفات الأسبوع
  for (const cfg of job.xs) {
    const K = cfg.K || 5, L = cfg.look*96, need = Math.max(cfg.look, 14)*96 + 96;
    for (const s of syms) per[s].raw[cfg.name] = [];
    let weeks = 0;
    for (let T = mon0; T + WEEK <= end; T += WEEK) {
      const c = [];
      for (const s of syms) { const D = per[s].D, i = (T - D.t0)/M15;
        if (!Number.isInteger(i) || i < need || i >= D.c.length) continue;
        let vol = 0; for (let k = i - 672; k < i; k++) vol += D.v[k]; if (!(vol > 0)) continue;
        let r;
        if (cfg.by === "fund") {   // 11/12: تمويل — مجموع التمويل المدفوع بآخر look يوم (أحداث t < T بس؛ المجموع مش المتوسط لأنه في عملات كل 4س وعملات كل 8س)
          const F = per[s].F, lo = T - cfg.look*DAY; let sm = 0, nf = 0, first = null, last = null;   // لازم تغطية كاملة: أول حدث ≤ lo+12س، آخر حدث ≥ T−12س، ≥ 2·look حدث
          for (let q = F.length - 1; q >= 0; q--) { const f = F[q]; if (f.t >= T) continue; if (f.t < lo) break; sm += f.rate; nf++; if (last === null) last = f.t; first = f.t; }
          if (nf < 2*cfg.look || first > lo + DAY/2 || last < T - DAY/2) continue; r = sm;
        } else r = D.c[i-1]/D.c[i-1-L] - 1;
        if (!isFinite(r)) continue;
        c.push({ s, r, i }); }
      if (c.length < 4*K) continue;
      c.sort((a, z) => (z.r - a.r) || (a.s < z.s ? -1 : 1));   // الأعلى أول
      const top = c.slice(0, K), bot = c.slice(-K);
      const put = (x, d) => { const D = per[x.s].D, xi = Math.min(x.i + 672, D.c.length) - 1;
        per[x.s].raw[cfg.name].push({ d, e: x.i, x: xi, rawIn: D.o[x.i], rawOut: D.c[xi], why: "TIME" }); };
      for (const x of top) put(x, cfg.rev ? -1 : 1);
      for (const x of bot) put(x, cfg.rev ? 1 : -1);
      weeks++;
    }
    names.push(cfg.name); console.log("xs", cfg.name, "weeks", weeks);
  }
  return names;
}

// ---------- 12/12: شورت الإدراجات الجديدة (listing decay) — فكرة جديدة ما بتلمس المحرك ----------
// job.listShort = [{ name, wait (أيام), hold (أيام), btcCtl? }] — لكل عملة أول شمعة 15د إلها بالأرشيف ≥ LAB_START + يوم (يعني انضافت جوّا فترة المختبر):
// شورت على فتح أول شمعة 4س (شبكة 00:00 UTC) بعد الإدراج + wait يوم، خروج على إغلاق آخر شمعة بعد hold يوم (TIME = taker + انزلاق)، بلا وقف، التمويل محسوب.
// صفقة ما خلصت مدتها كاملة بالبيانات = ما بتنحسب (ما في نتيجة ناقصة). btcCtl = صف مقارنة: شورت BTC بنفس الدخول والخروج بالزبط (معلومة: هل هو بس بيتا السوق؟).
// تاريخ الإدراج معروف لحظة الدخول → ما في نظر للمستقبل (الكون نفسه = عملات عايشة بشهر المرجع: تحيّز ضد الفرضية لأنه العملات اللي انشطبت مش فيه).
function applyList(job, per) {
  const syms = Object.keys(per), names = [];
  for (const cfg of job.listShort) {
    for (const s of syms) { per[s].raw[cfg.name] = []; if (cfg.btcCtl) per[s].raw[cfg.btcCtl] = []; }
    const H = cfg.hold*96, B = per.BTCUSDT && per.BTCUSDT.D; let n = 0, inc = 0, old = 0;
    for (const s of syms) { const L0 = LIST_TS[s]; if (!isFinite(L0) || L0 < E.LAB_START + DAY) { old++; continue; }
      const D = per[s].D, T = Math.ceil((L0 + cfg.wait*DAY)/H4)*H4, i = (T - D.t0)/M15;
      if (!Number.isInteger(i) || i < 0 || i + H > D.c.length) { inc++; continue; }
      per[s].raw[cfg.name].push({ d: -1, e: i, x: i + H - 1, rawIn: D.o[i], rawOut: D.c[i + H - 1], why: "TIME" }); n++;
      if (cfg.btcCtl && B) { const bi = (T - B.t0)/M15; if (Number.isInteger(bi) && bi >= 0 && bi + H <= B.c.length) per.BTCUSDT.raw[cfg.btcCtl].push({ d: -1, e: bi, x: bi + H - 1, rawIn: B.o[bi], rawOut: B.c[bi + H - 1], why: "TIME" }); } }
    if (cfg.btcCtl) per.BTCUSDT && per.BTCUSDT.raw[cfg.btcCtl].sort((a, z) => a.e - z.e);
    names.push(cfg.name); if (cfg.btcCtl) names.push(cfg.btcCtl);
    console.log("listShort", cfg.name, "trades", n, "| not in window/old", old, "| hold not complete", inc);
  }
  return names;
}

// ---------- 07/12: placebo —هل إشارة ⭐S15 (سحب + كسر هيكل) فيها معلومة، ولا الربح من فلتر الترند وطريقة الخروج بس؟ (المحرك ما تغيّر) ----------
// job.placebo = { from, R, hold, draws, skip: [عملات ما بتنحسب] } — بدون حد slots. لكل صفقة حقيقية: دخول بديل بنفس العملة والاتجاه، مزاح عشوائياً 6..180 شمعة 4س
// (قبل أو بعد، بنفس الفترة تدريب/اختبار/جديدة)، لازم يمرق بنفس فلتر EMA200، وقفه بنفس عدد الـATR، ونفس الهدف والمدة ونفس حد 15%.
// الإزاحة بتتحدد من (السحبة، وقت الدخول، الاتجاه) مش من العملة → الصفقات اللي فاتت مع بعض بتضل مع بعض، ونفس الإزاحات بكل الأكوان (فينا نجمعهم بعدين).
function rng32(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0)/4294967296; }; }
function simEntry(I, k, d, risk, R, hold) {   // نفس ترتيب خروج S15.run: فجوة وقف ← وقف ← فجوة هدف ← هدف ← وقت
  const en = I.O[k], stop = en - d*risk, tgt = en + d*R*risk;
  for (let j = k; j < I.n; j++) { const o = I.O[j], end = (raw, why) => ({ d, e: k*16, x: j*16 + 15, rawIn: en, rawOut: raw, why, open: false });
    if (d*(o - stop) <= 0) return end(o, "INIT_STOP");
    if (d === 1 ? I.L[j] <= stop : I.H[j] >= stop) return end(stop, "INIT_STOP");
    if (d*(o - tgt) >= 0) return end(o, "TARGET");
    if (d === 1 ? I.H[j] >= tgt : I.L[j] <= tgt) return end(tgt, "TARGET");
    if (j - k + 1 >= hold) return end(I.C[j], "TIME"); }
  return null;
}
function jobPlacebo(job, per) {
  const c = job.placebo, P = Pmain(job), B = c.draws || 300, skip = new Set(c.skip || []), S15x = vm.runInContext("S15", ctx);
  const mk = () => [0, 1, 2].map(() => ({ n: 0, g: 0, net: 0, gp: 0, gl: 0 })), real = mk(), draws = Array.from({ length: B }, mk), weeks = [{}, {}, {}];
  const gOf = t => t.d*(t.rawOut - t.rawIn)/t.rawIn*P.notional;
  const add = (a, g, net) => { a.n++; a.g += g; a.net += net; if (net > 0) a.gp += net; else a.gl -= net; };
  let bad = 0, tot = 0, miss = 0, coins = 0;
  for (const s of Object.keys(per)) { if (skip.has(s)) continue; coins++;
    const { D, F, I16: I, raw } = per[s], Q = S15x.prepare(I), end = I.n - c.hold;
    for (const t of raw[c.from] || []) { const k = t.e/16, risk = Math.abs(t.rawIn - t.stop), a0 = Q.atr[k-1]; if (k > end || !a0) continue;
      const z = simEntry(I, k, t.d, risk, c.R, c.hold); tot++; if (!z || z.x !== t.x || z.why !== t.why || Math.abs(z.rawOut - t.rawOut) > 1e-9*t.rawOut) bad++;   // لازم 0: محاكي الخروج = المحرك
      const eTs = D.t0 + t.e*M15, p = E.periodOf(eTs), m = E.money(t, D, P, F, 0), g = gOf(t); add(real[p], g, m.net);
      const w = Math.floor(eTs/(7*DAY)), W = weeks[p][w] || (weeks[p][w] = [0, 0, 0]); W[0]++; W[1] += g; W[2] += m.net;
      for (let b = 0; b < B; b++) { const rnd = rng32(Math.imul(Math.floor(eTs/H4), 73856093) ^ Math.imul(b + 1, 19349663) ^ (t.d === 1 ? 0 : 83492791)); let ok = false;
        for (let q = 0; q < 60 && !ok; q++) { const sh = (6 + Math.floor(rnd()*175))*(rnd() < 0.5 ? -1 : 1), k2 = k + sh;
          if (k2 < 200 || k2 > end || Q.ema[k2-1] === null || (I.C[k2-1] - Q.ema[k2-1])*t.d <= 0 || E.periodOf(D.t0 + k2*H4) !== p) continue;
          const r2 = risk/a0*Q.atr[k2-1]; if (!(r2 > 0) || r2/I.O[k2] > 0.15) continue;
          const y = simEntry(I, k2, t.d, r2, c.R, c.hold); if (!y) continue;
          add(draws[b][p], gOf(y), E.money(y, D, P, F, 0).net); ok = true; }
        if (!ok) miss++; } } }
  const av = (a, f) => a.n ? a[f]/a.n : 0, lines = [`# PLACEBO ${c.from} | بدون حد slots | ${coins} coins | draws ${B} | simulator mismatches ${bad}/${tot} (لازم 0) | placebo بدون بديل ${miss}`];
  E.PERIODS.forEach((nm, p) => { for (const f of ["g", "net"]) { const d = draws.map(x => av(x[p], f)).sort((a, b) => a - b), r = av(real[p], f);
    lines.push(`${nm} ${f === "g" ? "gross/t" : "net/t"}: حقيقي ${f2(r)}$ (n=${real[p].n} PF${pfS(real[p].gl ? real[p].gp/real[p].gl : 0)}) | عشوائي وسط ${f2(d[B >> 1])}$ [5% ${f2(d[Math.floor(B*.05)])} .. 95% ${f2(d[Math.floor(B*.95)])}] | p=${((1 + d.filter(x => x >= r).length)/(B + 1)).toFixed(3)}`); } });
  const r3 = x => +x.toFixed(3);
  lines.push("POOL " + JSON.stringify({ real: real.map(a => [a.n, r3(a.g), r3(a.net), r3(a.gp), r3(a.gl)]), draws: draws.map(x => x.map(a => [a.n, r3(a.g), r3(a.net)])), weeks: weeks.map(w => Object.entries(w).map(([k, v]) => [+k, v[0], r3(v[1]), r3(v[2])])) }), "");
  return lines.join("\n");
}

// ---------- 13/12: هدف السيولة المقابلة (liqT) على ⭐S15* — بدون تغيير بالمحرك ----------
// «بركة السيولة المقابلة» لحظة الدخول (شموع 4س مسكّرة بس، شمعة الإشارة s = k−1): أحدث قمة pivot (3/3 صارمة، نفس تعريف S15) مؤكدة (i+3 ≤ s)
// بآخر look شمعة، ما انكسرت لحد s (كل الـhighs بعدها أوطى منها)، وأعلى من سعر الدخول — للشورت نفس الشي بالقيعان. = أقرب ستوبات فوق السعر ما انلمست.
// rP = بعدها عن الدخول بوحدات R (R = مسافة الوقف).
// mode "tgt": الهدف = البركة إذا lo ≤ rP ≤ hi، غير هيك (أو ما في بركة) = R×المخاطرة (نفس الأصل). نفس الوقف ونفس المدة hold — إعادة محاكاة بـ simEntry (نفس ترتيب المحرك).
// mode "check": نفس المحاكاة بهدف R دايماً — لازم تطابق المحرك 100% (عدد الاختلافات بالـlog لازم 0).
// mode "room": فلتر بس — تخطّى الصفقة إذا في بركة أقرب من room×R (الخروج نفسه).
// بعد إعادة المحاكاة: صفقة لاحقة على نفس العملة بتنحسب بس إذا شمعة إشارتها بعد شمعة الخروج الجديدة (زي المحرك). صفقات كان المحرك منعها ما بترجع (تقريب محافظ).
function liqPool(I, k, d, entry, look) {
  const s = k - 1, A = d === 1 ? I.H : I.L; let run = -Infinity*d;   // run = أعلى high (لونج) / أوطى low (شورت) بعد i لحد s
  for (let i = s; i >= Math.max(3, s - look); i--) {
    if (i + 3 <= s && i + 3 < I.n) { let piv = true; for (let j = i - 3; j <= i + 3; j++) if (j !== i && !((A[i] - A[j])*d > 0)) { piv = false; break; }
      if (piv && (A[i] - run)*d > 0 && (A[i] - entry)*d > 0) return A[i]; }
    run = d === 1 ? Math.max(run, A[i]) : Math.min(run, A[i]);
  }
  return null;
}
function applyLiqT(job, per) {
  const names = [];
  for (const c of job.liqT) {
    let tot = 0, bad = 0, withPool = 0, used = 0, dropped = 0, skipped = 0;
    for (const s of Object.keys(per)) { const { I16: I } = per[s], raw = per[s].raw[c.from] || [], out = []; let busyBar = -Infinity;
      for (const t of raw) { const k = t.e/16, risk = Math.abs(t.rawIn - t.stop); tot++;
        const pool = liqPool(I, k, t.d, t.rawIn, c.look || 120), rP = pool === null ? null : (pool - t.rawIn)*t.d/risk; if (pool !== null) withPool++;
        if (c.mode === "room") { if (rP !== null && rP < c.room) { skipped++; continue; } out.push(t); continue; }
        if (k - 1 <= busyBar) { dropped++; continue; }
        const R = c.mode === "tgt" && rP !== null && rP >= c.lo && rP <= c.hi ? rP : c.R; if (R !== c.R) used++;
        const z = simEntry(I, k, t.d, risk, R, c.hold); if (!z) { dropped++; continue; }
        if (c.mode === "check" && (z.x !== t.x || z.why !== t.why || Math.abs(z.rawOut - t.rawOut) > 1e-9*t.rawOut)) bad++;
        const tgt = t.rawIn + t.d*R*risk; out.push({ ...t, x: z.x, rawOut: z.rawOut, why: z.why, target: tgt, name: c.name }); busyBar = (z.x - 15)/16; }
      per[s].raw[c.name] = out; }
    names.push(c.name);
    console.log(`liqT ${c.name}: trades ${tot} | with pool ${withPool} | pool target used ${used} | room-skipped ${skipped} | dropped (overlap) ${dropped} | check mismatches ${bad}`);
    LIQT_LOG.push(`# liqT ${c.name} (${c.mode}): صفقات المصدر ${tot} | فيها بركة ${withPool} | هدف البركة انستعمل ${used} | انشالت (room) ${skipped} | انشالت (تداخل) ${dropped}` + (c.mode === "check" ? ` | اختلافات عن المحرك ${bad} (لازم 0)` : ""));
  }
  return names;
}
let LIQT_LOG = [];

// ---------- نوع 2: اختيار متحرك (شغّل اللي شغال) ----------
function jobRolling(job, per, coins) {
  const P = Pmain(job), rank = Object.fromEntries(coins.map((c, i) => [c, i])), now = Math.max(...Object.values(per).map(x => x.D.t0 + x.D.c.length*M15));
  const names = job.strategies, T = {};
  for (const name of names) T[name] = E.portfolio(flatOf(per, name, P, rank), job.slots || 10).taken;
  const mStarts = []; { const d = new Date(E.LAB_START); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1); while (d.getTime() < now) { mStarts.push(d.getTime()); d.setUTCMonth(d.getUTCMonth() + 1); } }
  const out = [];
  const pfOf = a => { let gp = 0, gl = 0; for (const t of a) { if (t.net > 0) gp += t.net; else gl -= t.net; } return gl ? gp/gl : (gp ? 99 : 0); };
  for (const look of job.lookbacks || [30, 60, 90]) for (const thr of job.thresholds || [1.1, 1.2, 1.3]) {
    let tot = 0, n = 0, eq = 0, peak = 0, dd = 0, monthsPos = 0, monthsAct = 0; const rows = [], all = [];
    for (let k = 0; k < mStarts.length; k++) {
      const ms = mStarts[k], me = k + 1 < mStarts.length ? mStarts[k+1] : now; if (ms - look*DAY < E.LAB_START) continue;
      const on = names.filter(nm => { const past = T[nm].filter(t => t.xTs <= ms && t.eTs >= ms - look*DAY); return past.length >= (job.minTrades || 20) && pfOf(past) >= thr; });
      const tr = on.flatMap(nm => T[nm].filter(t => t.eTs >= ms && t.eTs < me));
      const net = tr.reduce((a, t) => a + t.net, 0); tot += net; n += tr.length; all.push(...tr);
      if (on.length) { monthsAct++; if (net > 0) monthsPos++; }
      eq += net; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq);
      rows.push(`${new Date(ms).toISOString().slice(0, 7)} on=${on.length} n=${tr.length} ${f2(net)}$ [${on.join(", ")}]`);
    }
    out.push(`## lookback ${look}d PF>=${thr} | total ${f2(tot)}$ n=${n} PF${pfS(pfOf(all))} DD${dd.toFixed(0)}$ | active months ${monthsAct}, positive ${monthsPos}`, ...rows, "");
  }
  // مرجع: كل الاستراتيجيات دايماً شغالة، وكل وحدة لحالها
  const base = names.map(nm => ({ nm, net: T[nm].reduce((a, t) => a + t.net, 0), n: T[nm].length })).sort((a, b) => b.net - a.net);
  out.push("## reference: each strategy always on (same period)", ...base.map(x => `${x.nm}: n=${x.n} ${f2(x.net)}$`));
  return out.join("\n");
}

function pushFiles(files, msg) {   // فحوصات متوازية: كل واحد بيرفع ملفاته، ومع إعادة محاولة
  try { execSync(`git add ${files.map(f => `"${f}"`).join(" ")} && git commit -q -m "nexora-lab: ${msg}"`, { cwd: ROOT, stdio: "inherit" }); } catch (e) { return; }
  for (let k = 0; k < 8; k++) { try { execSync("git pull --rebase -q && git push -q", { cwd: ROOT, stdio: "inherit" }); return; } catch (e) { try { execSync("git rebase --abort", { cwd: ROOT }); } catch (_) {} execSync(`sleep ${2 + k*3}`); } }
  console.log("push failed after retries");
}
// عملات من أرشيف بايننس (USDT فيوتشر) ما استعملناها: لازم يكون إلها بيانات بالشهر الماضي، وعيّنة ثابتة (hash) بعدد limit
async function archiveCoins(cfg) {
  const ex = new Set(cfg.exclude || []), syms = []; let marker = "";
  for (let page = 0; page < 20; page++) {
    const url = `https://s3-ap-northeast-1.amazonaws.com/data.binance.vision?delimiter=/&prefix=data/futures/um/monthly/klines/${marker ? "&marker=" + encodeURIComponent(marker) : ""}`;
    const xml = await (await fetch(url)).text();
    const got = [...xml.matchAll(/<Prefix>data\/futures\/um\/monthly\/klines\/([A-Z0-9]+)\/<\/Prefix>/g)].map(m => m[1]);
    syms.push(...got);
    const nm = xml.match(/<NextMarker>([^<]+)<\/NextMarker>/); if (!/<IsTruncated>true/.test(xml) || !nm) break; marker = nm[1];
  }
  const bad = /^(USDC|BUSD|TUSD|FDUSD|USDP|DAI|BTCDOM|DEFI|FOOTBALL|BLUEBIRD)/;
  const cand = [...new Set(syms)].filter(x => x.endsWith("USDT") && !ex.has(x) && !bad.test(x));
  // 01/12: refMonth = شهر المرجع (لازم العملة يكون إلها بيانات فيه) — بثبّت الكون مهما كان تاريخ التشغيل.
  // بدونه: الشهر الماضي، وإذا ملفه الشهري لسا ما انرفع (أول أيام الشهر) → الشهر اللي قبله (كان بيرجع 0 عملات)
  const mAgo = k => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - k, 1)).toISOString().slice(0, 7);
  let lastMonth = cfg.refMonth || mAgo(1);
  if (!cfg.refMonth) { const r = await fetch(`https://data.binance.vision/data/futures/um/monthly/klines/BTCUSDT/15m/BTCUSDT-15m-${lastMonth}.zip`, { method: "HEAD" }).catch(() => null); if (!(r && r.ok)) lastMonth = mAgo(2); }
  console.log("archive ref month:", lastMonth);
  const pick = async (list, seed, limit, skip) => {
    const h = x => crypto.createHash("sha1").update(x + (seed || "nexora")).digest("hex");
    const out = [];
    for (const x of [...list].sort((a, b) => h(a) < h(b) ? -1 : 1)) {
      if (out.length >= (limit || 100)) break;
      if (skip && skip.has(x)) continue;
      const r = await fetch(`https://data.binance.vision/data/futures/um/monthly/klines/${x}/15m/${x}-15m-${lastMonth}.zip`, { method: "HEAD" }).catch(() => null);
      if (!(r && r.ok)) continue;
      if (cfg.notIn) {   // 12/12: بس عملات ما إلها ملف بهالشهر (يعني انضافت بعده) — لفحص الإدراجات الجديدة
        let r2 = null; for (let k = 0; k < 3 && !r2; k++) r2 = await fetch(`https://data.binance.vision/data/futures/um/monthly/klines/${x}/15m/${x}-15m-${cfg.notIn}.zip`, { method: "HEAD" }).catch(() => null);
        if (!r2 || r2.status !== 404) continue; }
      out.push(x);
    }
    return out;
  };
  // excludeSamples: [{seed, limit}] = استبعد عيّنات أكوان سابقة (نفس الخوارزمية بالزبط) عشان الكون الجديد ما يتداخل معها
  const skip = new Set();
  for (const s of (cfg.excludeSamples || [])) for (const x of await pick(cand, s.seed, s.limit)) skip.add(x);
  if (skip.size) console.log("excluded earlier samples:", skip.size);
  const out = await pick(cand, cfg.seed, cfg.limit, skip.size ? skip : null);
  if (!out.length) throw new Error("archiveCoins: 0 coins (ref month " + lastMonth + ")");
  return out;
}

if (require.main === module) (async () => {
  const jobsDir = process.env.JOBS_DIR || path.join(__dirname, "jobs"), resDir = process.env.RES_DIR || path.join(__dirname, "results");
  const jobs = fs.readdirSync(jobsDir).filter(f => f.endsWith(".json"));
  const engineHash = crypto.createHash("sha1").update(grab("nexora/index.html", "engine")).digest("hex").slice(0, 8);
  const todo = [];
  for (const f of jobs) {
    const raw = fs.readFileSync(path.join(jobsDir, f), "utf8"), job = JSON.parse(raw), id = f.replace(/\.json$/, "");
    const hash = crypto.createHash("sha1").update(raw + engineHash + (job.daily ? new Date().toISOString().slice(0, 10) : "")).digest("hex").slice(0, 10);
    const rf = path.join(resDir, id + ".txt"); const old = fs.existsSync(rf) ? fs.readFileSync(rf, "utf8") : "";
    if (old.includes(`hash=${hash}`) && !process.env.FORCE) continue;
    todo.push({ id, job, hash, rf });
  }
  if (process.env.ONLY_CHANGED !== undefined) { const keep = process.env.ONLY_CHANGED.split(",").filter(Boolean); todo.splice(0, todo.length, ...todo.filter(t => keep.includes(t.id))); }
  if (process.env.LIST) { fs.writeFileSync(process.env.LIST, JSON.stringify(todo.sort((a, b) => (b.job.priority || 0) - (a.job.priority || 0)).map(t => t.id))); console.log("todo:", todo.map(t => t.id).join(",")); return; }
  if (process.env.ONLY) { const keep = process.env.ONLY.split(","); todo.splice(0, todo.length, ...todo.filter(t => keep.includes(t.id))); }
  if (!todo.length) { console.log("nothing to do"); return; }
  todo.sort((a, b) => (b.job.priority || 0) - (a.job.priority || 0));
  const coins = [...new Set(todo.flatMap(t => t.job.coins))];
  // نسخ معدّلة من استراتيجية موجودة (نفس الكود، إعدادات مختلفة)
  for (const t of todo) for (const v of (t.job.variants || [])) { const b = E.STRATS.find(s => s.name === v.base); if (b && !E.STRATS.find(s => s.name === v.name)) E.STRATS.push({ ...b, ...v, base: undefined }); }
  for (const t of todo) if (t.job.variants) t.job.strategies = [...(t.job.strategies || []), ...t.job.variants.map(v => v.name)];
  for (const t of todo) if (t.job.pairs) t.job.strategies = [...new Set(t.job.pairs.flat())];
  const names = [...new Set(todo.flatMap(t => t.job.strategies))];
  const strats = E.STRATS.filter(s => names.includes(s.name));
  const missing = names.filter(n => !strats.find(s => s.name === n)); if (missing.length) console.log("unknown strategies:", missing);
  const t0 = Date.now();
  for (let { id, job, hash, rf } of todo) try {   // كل فحص: بس عملاته واستراتيجياته (أسرع)
    if (job.coinsFromArchive) { job.coins = await archiveCoins(job.coinsFromArchive); console.log("archive coins:", job.coins.length, job.coins.join(",")); }
    if (job.addCoins) job.coins = [...new Set([...job.coins, ...job.addCoins])];   // 12/12: عملات إضافية (مثلاً BTC لصف المقارنة)
    const sub = await universe(job.coins, strats.filter(s => job.strategies.includes(s.name)), !!job.m5, job.phaseH || 0);
    let body;
    if (job.breadth) { const nm = applyBreadth(job, sub); job = { ...job, strategies: nm, slots: job.slots }; }
    if (job.postF && job.postF.some(f => f.btcVol)) { const lk = job.postF.find(f => f.btcVol).btcVol.lookDays || 180; if (!BTCVOL || BTCVOL.lookDays !== lk) await loadBtcVol(lk); }
    if (job.postF && job.postF.some(f => f.age)) await loadListing(Object.keys(sub));
    POSTF_LOG = []; if (job.postF && job.postF.some(f => f.oi)) await loadOI(sub, job.postF.find(f => f.oi).from);
    if (job.postF) { const nm = applyPostF(job, sub); job = { ...job, strategies: [...job.strategies, ...nm] }; }
    if (job.listShort) { await loadListing(Object.keys(sub)); const nm = applyList(job, sub); job = { ...job, strategies: [...job.strategies, ...nm] }; }
    if (job.xs) { const nm = applyXS(job, sub); job = { ...job, strategies: [...job.strategies, ...nm] }; }
    LIQT_LOG = []; if (job.liqT) { const nm = applyLiqT(job, sub); job = { ...job, strategies: [...job.strategies, ...nm] }; }
    if (job.derive) { const nm = applyDerive(job, sub); job = { ...job, strategies: [...job.strategies.filter(n => !/كل الإشارات/.test(n)), ...nm] }; }
    if (job.type === "confirm") {   // دمج: صفقة A بتنحسب بس إذا B فاتحة صفقة بنفس الاتجاه على نفس العملة لحظة الدخول
      const names = [];
      for (const [A, B] of job.pairs) { const nm = `${A} ✚ ${B}`; names.push(nm);
        for (const sym of Object.keys(sub)) { const r = sub[sym].raw, bt = r[B] || [];
          r[nm] = (r[A] || []).filter(a => bt.some(b => b.d === a.d && b.e <= a.e && a.e <= b.x)); } }
      body = jobMulti({ ...job, strategies: [...new Set(job.pairs.flatMap(p => p))].concat(names), select: true, selectOnly: names }, sub, job.coins);
    } else body = job.type === "rolling" ? jobRolling(job, sub, job.coins) : jobMulti(job, sub, job.coins);
    if (job.placebo) for (const c of [].concat(job.placebo)) body += "\n" + jobPlacebo({ ...job, placebo: c }, sub);   // 16/12: placebo ممكن يكون مصفوفة (كل عنصر = فحص لحاله؛ عنصر واحد = نفس الأصل بالزبط)
    if (POSTF_LOG.length) body += "\n" + POSTF_LOG.join("\n") + "\n";
    if (LIQT_LOG.length) body += "\n" + LIQT_LOG.join("\n") + "\n";
    const head = `NEXORA LAB (GitHub) | ${id} | ${new Date().toISOString()} | hash=${hash} | engine=${engineHash} | coins ${Object.keys(sub).length} | slots ${job.slots || 10} | taker 0.05% maker 0.02% slip 0.01% | $${job.notional || 200}/trade | periods: train<${new Date(E.LAB_SPLIT).toISOString().slice(0,10)}, test<${new Date(E.LAB_END).toISOString().slice(0,10)}, fresh after\n`;
    fs.writeFileSync(rf, head + body + "\n"); console.log("wrote", rf);
    if (job.type !== "rolling" && LAST_SUM) {   // ملخص للمنصة: حكم كل استراتيجية
      const sdir = path.join(resDir, "summary"); fs.mkdirSync(sdir, { recursive: true });
      const sf = path.join(sdir, id + ".json"), sumj = {};
      const pick = x => ({ n: x.n, usd: +x.usd.toFixed(2), pf: +Math.min(x.pf, 99).toFixed(3), t: +x.t.toFixed(2), gross: +x.gross.toFixed(3), avg: +x.avg.toFixed(4), dd: +x.dd.toFixed(1), win: +x.win.toFixed(1) });
      for (const r of LAST_SUM) sumj[r.name] = { at: new Date().toISOString(), verdict: r.v, verdictMaker: r.vm, coinsAll3: r.coins, coins: r.nc, quarters: r.q, notional: job.notional || 200, train: pick(r.s[0]), test: pick(r.s[1]), fresh: pick(r.s[2]) };
      fs.writeFileSync(sf, JSON.stringify(sumj));
      if (process.env.CI) pushFiles([sf], "summary " + id);
    }
    if (process.env.CI) pushFiles([rf], id);   // نتيجة كل فحص بتنرفع أول ما تخلص
  
  } catch (err) {   // اكتب الخطأ بملف النتيجة عشان نشوفه
    console.error(err); fs.writeFileSync(rf, `NEXORA LAB ERROR | ${id} | ${new Date().toISOString()}\n${err && err.stack || err}\n`);
    if (process.env.CI) pushFiles([rf], "error " + id);
  }
  console.log("done in", ((Date.now() - t0)/1000).toFixed(0), "s");
})().catch(e => { console.error(e); process.exit(1); });

module.exports = { oiChg, sweepBarOf, parseMetrics, setOI: o => { OIMAP = o; }, applyLiqT, liqPool, applyList, setListTs: o => { LIST_TS = o; }, applyXS, jobPlacebo, jobMulti, klines, funding, E, applyBreadth, applyPostF, buildD, loadBtcVol, btcVol: () => BTCVOL };
