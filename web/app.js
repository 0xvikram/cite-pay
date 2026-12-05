// Cite & Pay front end: ask, watch it work, see exactly where the money went.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const hbar = (t) => { const n = Number(t) / 1e8; return (n >= 1 ? n.toFixed(2) : n.toFixed(4)).replace(/\.?0+$/, "") + " ℏ"; };
const pct = (x) => `${Math.round(x * 100)}%`;
const COLORS = ["--s1", "--s2", "--s3", "--s4", "--s5", "--s6", "--s7", "--s8", "--s9"].map((v) => `var(${v})`);
const HOUSE = "var(--ink)";
const HS = (kind, id) => `https://hashscan.io/testnet/${kind}/${id}`;
const short = (id) => (id.length > 26 ? id.slice(0, 12) + "…" + id.slice(-8) : id);
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ── Scroll reveals: paper feeds out, the stamp lands, the tag swings, once each.
if (!REDUCED && "IntersectionObserver" in window) {
  document.documentElement.classList.add("anim");
  const io = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    e.target.classList.add("seen");
    io.unobserve(e.target);
  }), { threshold: 0.2 });
  $$("[data-rv]").forEach((el) => io.observe(el));
}

let INFO = null;
const EXAMPLES = ["Why did bitcoin drop today?", "What is HBAR trading at and why?", "What is ETH's price and what moved it this week?", "Why is gold rising?"];

// ── Demo wallet unlock: open the site with #demo=<token> once.
const m = location.hash.match(/demo=([a-f0-9]+)/);
if (m) { localStorage.setItem("demoToken", m[1]); history.replaceState(null, "", location.pathname + "#/"); }
const demoToken = localStorage.getItem("demoToken");
if (demoToken) $("#go-pay").classList.remove("hidden");

$("#examples").innerHTML = EXAMPLES.map((e) => `<button type="button">${esc(e)}</button>`).join("");
$("#examples").addEventListener("click", (e) => { if (e.target.tagName === "BUTTON") { $("#q").value = e.target.textContent; $("#q").focus(); } });

// ── Signature animation: a sample receipt prints line by line, then is stamped PAID.
const demo = (() => {
  const root = $("#demo"), feed = $(".feed", root), stamp = $("#demo-stamp");
  const rows = $$(".r", root);
  let run = 0, visible = true, stopped = false;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Hold the receipt's full height so the page does not move while it prints.
  const reserve = () => {
    feed.style.minHeight = "";
    rows.forEach((r) => { r.style.transition = "none"; r.classList.add("in"); });
    feed.style.minHeight = feed.offsetHeight + "px";
  };
  const clear = () => {
    rows.forEach((r) => { r.style.transition = "none"; r.classList.remove("in"); });
    stamp.classList.remove("in");
    void feed.offsetHeight;
    rows.forEach((r) => (r.style.transition = ""));
  };
  const finalState = () => { reserve(); stamp.classList.add("in"); };

  async function cycle(id) {
    const live = () => id === run && !stopped;
    reserve();
    clear();
    feed.classList.remove("out");
    await sleep(500);
    for (const r of rows) {
      if (!live()) return;
      if (r.dataset.d) await sleep(Number(r.dataset.d) - 260);
      r.classList.add("in");
      await sleep(260);
    }
    await sleep(380);
    if (!live()) return;
    stamp.classList.add("in");
    await sleep(4600);
    if (!live()) return;
    feed.classList.add("out");
    await sleep(520);
    if (live()) start();
  }

  async function start() {
    const id = ++run;
    while (!visible || document.hidden) { await sleep(400); if (id !== run || stopped) return; }
    cycle(id);
  }

  return {
    init() {
      const ready = document.fonts?.ready ?? Promise.resolve();
      if (REDUCED) { ready.then(finalState); return; }
      new IntersectionObserver(([e]) => (visible = e.isIntersecting), { threshold: 0.15 }).observe(root);
      let rt;
      addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => !stopped && start(), 250); });
      ready.then(start);
    },
    // Once a real answer is on the page the sample stops looping and rests fully printed.
    stop() { if (stopped) return; stopped = true; run++; feed.classList.remove("out"); finalState(); },
  };
})();
demo.init();

// ── Asking
let busy = false;
const run = async (mode) => {
  const question = $("#q").value.trim() || $("#q").placeholder;
  if (busy) return;
  busy = true;
  $("#err").classList.add("hidden");
  $("#result").classList.add("hidden");
  $$(".ask .btn").forEach((b) => (b.disabled = true));
  const steps = $$("#steps li");
  $("#steps").classList.remove("hidden");
  steps.forEach((li) => (li.className = ""));
  const lastStep = mode === "pay" ? steps.length : steps.length - 1;
  steps[steps.length - 1].classList.toggle("hidden", mode !== "pay");
  let i = 0;
  steps[0].className = "on";
  const tick = setInterval(() => { if (i < lastStep - 1) { steps[i].className = "done"; steps[++i].className = "on"; } }, mode === "pay" ? 2200 : 1500);
  try {
    const res = await fetch(mode === "pay" ? "/api/demo-ask" : "/api/preview", {
      method: "POST",
      headers: { "content-type": "application/json", ...(mode === "pay" ? { "x-demo-token": demoToken } : {}) },
      body: JSON.stringify({ question }),
    });
    const r = await res.json();
    if (!res.ok) throw new Error(r.error || `HTTP ${res.status}`);
    steps.forEach((li) => (li.className = li.classList.contains("hidden") ? "hidden" : "done"));
    render(r);
    if (r.id && !r.preview) history.replaceState(null, "", `#/r/${r.id}`);
    loadBooks();
  } catch (e) {
    $("#err").textContent = `Something went wrong: ${e.message}`;
    $("#err").classList.remove("hidden");
  } finally {
    clearInterval(tick);
    setTimeout(() => $("#steps").classList.add("hidden"), 600);
    $$(".ask .btn").forEach((b) => (b.disabled = false));
    busy = false;
  }
};
$("#ask").addEventListener("submit", (e) => { e.preventDefault(); run("preview"); });
$("#go-pay").addEventListener("click", () => run("pay"));

// ── Rendering a receipt
const words = (s) => s.toLowerCase().replace(/[^a-z0-9.%$ ]+/g, " ").split(/\s+/).filter((w) => w.length > 3);

function render(r) {
  demo.stop();
  const used = new Set([...Object.keys(r.shares || {})]);
  const order = [...r.sources].sort((a, b) => (used.has(b.id) - used.has(a.id)) || ((r.shares[b.id] || 0) - (r.shares[a.id] || 0)));
  const color = Object.fromEntries(order.map((s, i) => [s.id, COLORS[i % COLORS.length]]));
  const num = Object.fromEntries(order.map((s, i) => [s.id, i + 1]));
  const label = Object.fromEntries(r.sources.map((s) => [s.id, s.label]));

  const sentences = r.answer.map((s, i) => {
    const chips = [
      ...s.credited.map((c) => `<span class="cite" style="background:${color[c.id]}" title="${esc(label[c.id])}: backs ${pct(c.support)} of this sentence">${num[c.id]}</span>`),
      ...s.rejected.filter((x) => num[x.id]).map((x) => `<span class="cite no" title="${esc(label[x.id])}: ${esc(x.why)}">${num[x.id]}</span>`),
    ].join("");
    return `<span class="sent" tabindex="0" data-i="${i}" data-src="${esc(s.credited.map((c) => c.id).join(" "))}">${esc(s.text)}</span>${chips} `;
  }).join("");

  const fee = BigInt(r.feeTinybars);
  const segs = [
    ...r.payouts.map((p) => ({ id: p.id, t: BigInt(p.tinybars), c: color[p.id] })),
    ...r.held.map((h) => ({ id: h.id, t: BigInt(h.tinybars), c: color[h.id] })),
    { id: "house", t: BigInt(r.houseTinybars), c: HOUSE },
  ];
  const bar = segs.map((s) => `<i style="flex-grow:${Number(s.t)};background:${s.c}" title="${esc(label[s.id] || "Cite & Pay")}"></i>`).join("");

  const rows = [
    ...r.payouts.map((p) => `<li><div class="top"><span class="dot" style="background:${color[p.id]}"></span><b>${esc(p.label)}</b><span class="amt">${hbar(p.tinybars)}</span></div><small>paid · ${pct(p.share)} of credit · <a href="${HS("account", p.account)}" target="_blank" rel="noopener">${esc(p.account)}</a></small></li>`),
    ...r.held.map((h) => `<li><div class="top"><span class="dot" style="background:${color[h.id]}"></span><b>${esc(h.label)}</b><span class="amt">${hbar(h.tinybars)}</span></div><small>held · ${pct(h.share)} of credit · kept for them until they claim it</small></li>`),
    `<li><div class="top"><span class="dot" style="background:${HOUSE}"></span><b>Cite &amp; Pay</b><span class="amt">${hbar(r.houseTinybars)}</span></div><small>reads, inference ($${r.costs.inferenceUsd.toFixed(4)}) and margin</small></li>`,
  ].join("");

  const proof = [
    r.paymentTx && [`Asker's payment (x402)`, HS("transaction", r.paymentTx), r.paymentTx],
    r.payoutTx && [`All sources paid · one transfer`, HS("transaction", r.payoutTx), r.payoutTx],
    r.ledgerTx && INFO?.topic && [`Line on the public books (HCS)`, HS("topic", INFO.topic), INFO.topic],
    ...r.sources.filter((s) => s.readTx).map((s) => [`Read fee paid to ${s.label}`, HS("transaction", s.readTx), s.readTx]),
  ].filter(Boolean).map(([t, href, id]) => `<a href="${href}" target="_blank" rel="noopener"><span>${esc(t)} ↗</span><span>${esc(short(id))}</span></a>`).join("");

  const srcCards = order.map((s) => {
    const share = r.shares[s.id];
    const status = share ? (s.payTo ? `<span class="tag paid">paid ${pct(share)}</span>` : `<span class="tag held">held ${pct(share)}</span>`) : `<span class="tag no">$0</span>`;
    const text = r.sourceText?.[s.id];
    return `<div class="src ${share ? "" : "unused"}" data-id="${esc(s.id)}" style="--c:${color[s.id]}">
      <header><b>${num[s.id]} · ${esc(s.label)}</b>${status}</header>
      <div class="why">${s.kind === "x402" ? `outside agent · read fee ${hbar(s.readCost)}` : "public source"}${share ? "" : ` · ${esc(r.unpaid[s.id] || "not used")}`}</div>
      ${text ? `<p>${esc(text)}</p>` : ""}
    </div>`;
  }).join("");

  $("#result").innerHTML = `
    <div class="result">
      <div>
        <div class="sheet">
          <div class="when">${r.preview ? '<span class="tag prev">free preview · nobody paid</span>' : `Receipt ${esc(r.id)} · ${new Date(r.askedAt).toLocaleString()}`}</div>
          <div class="qline">${esc(r.question)}</div>
          <div class="answer"><p>${sentences}</p></div>
          <div class="meta-row"><span>${r.sources.length} sources read</span><span>${Object.keys(r.shares).length} credited</span><span>${r.answer.reduce((a, s) => a + s.rejected.length, 0)} citations refused</span><span>${(r.ms / 1000).toFixed(1)} s</span>${r.payer ? `<span>asked by <a href="${HS("account", r.payer)}" target="_blank" rel="noopener">${esc(r.payer)}</a></span>` : ""}</div>
        </div>
        <div class="srcs">${srcCards}</div>
      </div>
      <div class="rwrap">
        <div class="receipt">
          <div class="rhead"><b>CITE &amp; PAY</b><span>${r.preview ? "preview" : esc(r.id)}</span></div>
          <h3>Where the ${hbar(fee)} ${r.preview ? "would go" : "went"}</h3>
          <p class="rsub">${r.preview ? "Preview only. A paid ask settles exactly this split on Hedera." : "Settled on Hedera. Every source in one transfer."}</p>
          <div class="splitbar">${bar}</div>
          <ul class="rows">${rows}</ul>
          <div class="li total"><span>Fee</span><em></em><b>${hbar(fee)}</b></div>
          ${proof ? `<div class="proof">${proof}</div>` : ""}
          <div class="rfoot"><i class="barcode"></i><span>${r.preview ? "not settled" : "one Hedera transfer"}</span></div>
          <div class="stamp in ${r.preview ? "preview" : ""}">${r.preview ? "Preview" : "Paid"}</div>
        </div>
      </div>
    </div>`;
  $("#result").classList.remove("hidden");
  $("#result").scrollIntoView({ behavior: REDUCED ? "auto" : "smooth", block: "start" });

  // Point at a sentence: light up the sources that back it and mark the shared words.
  const on = (el) => {
    el.classList.add("hl");
    const ids = el.dataset.src.split(" ").filter(Boolean);
    const w = new Set(words(el.textContent));
    ids.forEach((id) => {
      const card = $(`.src[data-id="${CSS.escape(id)}"]`);
      if (!card) return;
      card.classList.add("hl");
      const p = card.querySelector("p");
      if (p) { p.dataset.raw ??= p.textContent; p.innerHTML = esc(p.dataset.raw).replace(/[A-Za-z0-9.,%$]+/g, (t) => (w.has(t.toLowerCase().replace(/[^a-z0-9.%$]/g, "")) ? `<mark>${t}</mark>` : t)); }
    });
  };
  const off = (el) => {
    el.classList.remove("hl");
    $$(".src.hl").forEach((c) => { c.classList.remove("hl"); const p = c.querySelector("p"); if (p?.dataset.raw) p.textContent = p.dataset.raw; });
  };
  $$(".sent", $("#result")).forEach((el) => {
    el.addEventListener("mouseenter", () => on(el));
    el.addEventListener("mouseleave", () => off(el));
    el.addEventListener("focus", () => on(el));
    el.addEventListener("blur", () => off(el));
  });
}

// ── Books, receipts, earners
async function loadBooks() {
  const [b, rs] = await Promise.all([fetch("/api/books").then((r) => r.json()), fetch("/api/receipts?n=12").then((r) => r.json())]);
  // The hero tally stays hidden until there is something to count.
  $("#tally").innerHTML = !b.answers ? "" : [
    [b.answers, "paid answers"],
    [hbar(BigInt(b.paidToSourcesTinybars) + BigInt(b.heldForSourcesTinybars)), "earned by sources"],
    [b.outsidePayers, "outside askers"],
    [INFO?.sources?.length ?? "–", "kinds of source"],
  ].map(([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`).join("");
  // Ledger lines; revenue and profit are the two that matter most.
  $("#booknums").innerHTML = [
    [hbar(b.revenueTinybars), "revenue from outside askers", 1],
    [b.outsidePayers, "outside askers"],
    [hbar(b.paidToSourcesTinybars), "paid to sources"],
    [hbar(b.heldForSourcesTinybars), "held for unclaimed sources"],
    [hbar(b.readCostsTinybars), "read fees to other agents"],
    [`$${b.inferenceUsd.toFixed(3)}`, "inference cost"],
    [hbar(b.profitTinybars), "profit (before inference)", 1],
    [hbar(b.excludedRelatedPaymentsTinybars), "related payments, excluded"],
  ].map(([v, l, key]) => `<div class="${key ? "key" : ""}"><span>${l}</span><i></i><b>${v}</b></div>`).join("");
  $("#bookproof").innerHTML = INFO?.topic ? `Rebuild these numbers yourself from the public ledger: <a href="${HS("topic", INFO.topic)}" target="_blank" rel="noopener">HCS topic ${INFO.topic}</a> · agent account <a href="${HS("account", INFO.account)}" target="_blank" rel="noopener">${INFO.account}</a>` : "";
  const related = new Set(b.relatedAccounts || []);
  // Tables only show once they have rows; an empty ledger should not look like a broken page.
  $("#receipts").closest(".tablewrap").classList.toggle("hidden", !rs.length);
  $("#earners").closest(".tablewrap").classList.toggle("hidden", !(b.topEarners || []).length);
  $("#receipts tbody").innerHTML = rs.map((r) => `<tr class="click" data-id="${esc(r.id)}"><td>${esc(r.question)}</td><td class="mono">${r.payer ? esc(r.payer) + (related.has(r.payer) ? ' <span class="tag prev">related</span>' : "") : "–"}</td><td>${r.payouts.length + r.held.length}</td><td class="r">${hbar(r.feeTinybars)}</td><td class="r">${hbar(r.payouts.concat(r.held).reduce((a, p) => a + BigInt(p.tinybars), 0n))}</td></tr>`).join("") || `<tr><td colspan="5">No paid answers yet.</td></tr>`;
  $("#earners tbody").innerHTML = (b.topEarners || []).map((e) => `<tr><td>${esc(e.name)}</td><td>${e.paid ? "outside agent" : "publisher"}</td><td class="r">${hbar(e.tinybars)}</td><td>${e.paid ? '<span class="tag paid">paid on Hedera</span>' : '<span class="tag held">held · claim it</span>'}</td></tr>`).join("") || `<tr><td colspan="4">No earnings yet.</td></tr>`;
}
$("#receipts").addEventListener("click", (e) => { const id = e.target.closest("tr")?.dataset.id; if (id) location.hash = `#/r/${id}`; });

async function route() {
  const id = location.hash.match(/^#\/r\/([a-f0-9]+)/)?.[1];
  if (!id) return;
  const r = await fetch(`/api/receipt/${id}`).then((x) => (x.ok ? x.json() : null));
  if (r) { $("#q").value = r.question; render(r); }
}
window.addEventListener("hashchange", route);

INFO = await fetch("/api/info").then((r) => r.json()).catch(() => null);
if (INFO?.account) $("#foot-links").innerHTML = `<a href="${HS("account", INFO.account)}" target="_blank" rel="noopener">Agent account ${esc(INFO.account)} ↗</a><a href="${HS("topic", INFO.topic)}" target="_blank" rel="noopener">Public books ${esc(INFO.topic)} ↗</a>`;
if (INFO?.ask?.priceTinybars) $("#go-pay").textContent = `Ask & pay ${hbar(INFO.ask.priceTinybars)}`;
loadBooks().catch(() => {});
route();
