// 07/12: تجميع نتائج placebo من كل الأكوان (نفس الإزاحات بكل الأكوان) — node nexora-lab/pool_placebo.js s15-placebo-r s15-placebo-u2 ...
const fs = require("fs"), path = require("path"), ids = process.argv.slice(2);
const X = ids.map(id => JSON.parse(fs.readFileSync(path.join(__dirname, "results", id + ".txt"), "utf8").split("\n").find(l => l.startsWith("POOL ")).slice(5)));
const sum = (a, f) => a.reduce((s, x) => s + f(x), 0), q = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length*p))], f = x => (x >= 0 ? "+" : "") + x.toFixed(2);
let seed = 20261207; const rnd = () => (seed = (seed*16807) % 2147483647)/2147483647;
["train", "test", "fresh"].forEach((nm, p) => {
  const n = sum(X, x => x.real[p][0]), B = X[0].draws.length, pf = sum(X, x => x.real[p][3])/sum(X, x => x.real[p][4]);
  console.log(`## ${nm} n=${n} PF${pf.toFixed(2)}`);
  for (const [k, lab] of [[1, "gross/t"], [2, "net/t"]]) {
    const r = sum(X, x => x.real[p][k])/n, d = Array.from({ length: B }, (_, b) => sum(X, x => x.draws[b][p][k])/sum(X, x => x.draws[b][p][0])).sort((a, z) => a - z);
    const W = new Map(); for (const x of X) for (const w of x.weeks[p]) { const o = W.get(w[0]) || [0, 0]; o[0] += w[1]; o[1] += w[k + 1]; W.set(w[0], o); }
    const ws = [...W.values()], bs = Array.from({ length: 5000 }, () => { let a = 0, b = 0; for (let i = 0; i < ws.length; i++) { const w = ws[Math.floor(rnd()*ws.length)]; a += w[0]; b += w[1]; } return b/a; }).sort((a, z) => a - z);
    console.log(`${lab}: real ${f(r)}$ | placebo median ${f(q(d, .5))}$ [5% ${f(q(d, .05))}, 95% ${f(q(d, .95))}] p=${((1 + d.filter(x => x >= r).length)/(B + 1)).toFixed(3)} | weekly bootstrap 90% of real [${f(q(bs, .05))}, ${f(q(bs, .95))}] (${ws.length} weeks)`);
  }
});
