// Cite & Pay front end: ask, watch it work, see exactly where the money went.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const hbar = (t) => { const n = Number(t) / 1e8; return (n >= 1 ? n.toFixed(2) : n.toFixed(4)).replace(/\.?0+$/, "") + " ℏ"; };
const pct = (x) => `${Math.round(x * 100)}%`;
const COLORS = ["--s1", "--s2", "--s3", "--s4", "--s5", "--s6", "--s7", "--s8", "--s9"].map((v) => `var(${v})`);
const HS = (kind, id) => `https://hashscan.io/testnet/${kind}/${id}`;
const short = (id) => (id.length > 26 ? id.slice(0, 12) + "…" + id.slice(-8) : id);

let INFO = null;
const EXAMPLES = ["Why did bitcoin drop today?", "What is HBAR trading at and why?", "What is ETH's price and what moved it this week?", "Why is gold rising?"];

// ── Demo wallet unlock: open the site with #demo=<token> once.
const m = location.hash.match(/demo=([a-f0-9]+)/);
if (m) { localStorage.setItem("demoToken", m[1]); history.replaceState(null, "", location.pathname + "#/"); }
const demoToken = localStorage.getItem("demoToken");
if (demoToken) $("#go-pay").classList.remove("hidden");

$("#examples").innerHTML = EXAMPLES.map((e) => `<button type="button">${esc(e)}</button>`).join("");
$("#examples").addEventListener("click", (e) => { if (e.target.tagName === "BUTTON") { $("#q").value = e.target.textContent; $("#q").focus(); } });

// ── Asking
let busy = false;
const run = async (mode) => {
  const question = $("#q").value.trim() || $("#q").placeholder;
  if (busy) return;
  busy = true;
  $("#err").classList.add("hidden");
  $("#result").classList.add("hidden");
  document.querySelectorAll(".ask .btn").forEach((b) => (b.disabled = true));
  const steps = [...document.querySelectorAll("#steps li")];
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
    steps.forEach((li) => li.className = li.classList.contains("hidden") ? "hidden" : "done");
    render(r);
    if (r.id && !r.preview) history.replaceState(null, "", `#/r/${r.id}`);
    loadBooks();
  } catch (e) {
    $("#err").textContent = `Something went wrong: ${e.message}`;
    $("#err").classList.remove("hidden");
  } finally {
    clearInterval(tick);
    setTimeout(() => $("#steps").classList.add("hidden"), 600);
    document.querySelectorAll(".ask .btn").forEach((b) => (b.disabled = false));
    busy = false;
  }
};
$("#ask").addEventListener("submit", (e) => { e.preventDefault(); run("preview"); });
$("#go-pay").addEventListener("click", () => run("pay"));

// ── Rendering a receipt
const words = (s) => s.toLowerCase().replace(/[^a-z0-9.%$ ]+/g, " ").split(/\s+/).filter((w) => w.length > 3);

function render(r) {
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
    return `<span class="sent" data-i="${i}" data-src="${s.credited.map((c) => c.id).join(" ")}">${esc(s.text)}</span>${chips} `;
  }).join("");

  const fee = BigInt(r.feeTinybars);
  const segs = [
    ...r.payouts.map((p) => ({ id: p.id, t: BigInt(p.tinybars), c: color[p.id] })),
    ...r.held.map((h) => ({ id: h.id, t: BigInt(h.tinybars), c: color[h.id] })),
    { id: "house", t: BigInt(r.houseTinybars), c: "var(--ink)" },
  ];
  const bar = segs.map((s) => `<i style="flex-grow:${Number(s.t)};background:${s.c}" title="${esc(label[s.id] || "Cite & Pay")}"></i>`).join("");

  const rows = [
    ...r.payouts.map((p) => `<li><span class="dot" style="background:${color[p.id]}"></span><span class="who"><b>${esc(p.label)}</b> <span class="tag paid">paid</span><small>${pct(p.share)} of credit · <a href="${HS("account", p.account)}" target="_blank" rel="noopener">${p.account}</a></small></span><span class="amt">${hbar(p.tinybars)}</span></li>`),
    ...r.held.map((h) => `<li><span class="dot" style="background:${color[h.id]}"></span><span class="who"><b>${esc(h.label)}</b> <span class="tag held">held</span><small>${pct(h.share)} of credit · kept for them until they claim it</small></span><span class="amt">${hbar(h.tinybars)}</span></li>`),
    `<li><span class="dot" style="background:var(--ink)"></span><span class="who"><b>Cite &amp; Pay</b><small>reads, inference ($${r.costs.inferenceUsd.toFixed(4)}) and margin</small></span><span class="amt">${hbar(r.houseTinybars)}</span></li>`,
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
        <div class="paper">
          <div class="kicker">${r.preview ? '<span class="tag prev">free preview · nobody paid</span>' : `Receipt ${esc(r.id)} · ${new Date(r.askedAt).toLocaleString()}`}</div>
          <div class="qline">${esc(r.question)}</div>
          <div class="answer"><p>${sentences}</p></div>
          <div class="meta-row"><span>${r.sources.length} sources read</span><span>${Object.keys(r.shares).length} credited</span><span>${r.answer.reduce((a, s) => a + s.rejected.length, 0)} citations refused</span><span>${(r.ms / 1000).toFixed(1)} s</span>${r.payer ? `<span>asked by <a href="${HS("account", r.payer)}" target="_blank" rel="noopener">${r.payer}</a></span>` : ""}</div>
        </div>
        <div class="srcs">${srcCards}</div>
      </div>
      <div>
        <div class="paper">
          <h3>Where the ${hbar(fee)} ${r.preview ? "would go" : "went"}</h3>
          <p class="sub">${r.preview ? "Preview only. A paid ask settles exactly this split on Hedera." : "Settled on Hedera. Every source in one transfer."}</p>
          <div class="splitbar">${bar}</div>
          <ul class="rows">${rows}</ul>
          ${proof ? `<div class="proof">${proof}</div>` : ""}
        </div>
      </div>
    </div>`;
  $("#result").classList.remove("hidden");
  $("#result").scrollIntoView({ behavior: "smooth", block: "start" });

  // Hover a sentence: light up the sources that back it and mark the shared words.
  $("#result").querySelectorAll(".sent").forEach((el) => {
    el.addEventListener("mouseenter", () => {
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
    });
    el.addEventListener("mouseleave", () => {
      el.classList.remove("hl");
      document.querySelectorAll(".src.hl").forEach((c) => { c.classList.remove("hl"); const p = c.querySelector("p"); if (p?.dataset.raw) p.textContent = p.dataset.raw; });
    });
  });
}

// ── Books, receipts, earners
async function loadBooks() {
  const [b, rs] = await Promise.all([fetch("/api/books").then((r) => r.json()), fetch("/api/receipts?n=12").then((r) => r.json())]);
  $("#tally").innerHTML = [
    [b.answers, "paid answers"],
    [hbar(BigInt(b.paidToSourcesTinybars) + BigInt(b.heldForSourcesTinybars)), "earned by sources"],
    [b.outsidePayers, "outside askers"],
    [INFO?.sources?.length ?? "–", "kinds of source"],
  ].map(([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`).join("");
  $("#booknums").innerHTML = [
    [hbar(b.revenueTinybars), "revenue from outside askers"],
    [hbar(b.paidToSourcesTinybars), "paid to sources"],
    [hbar(b.heldForSourcesTinybars), "held for unclaimed sources"],
    [hbar(b.readCostsTinybars), "read fees to other agents"],
    [`$${b.inferenceUsd.toFixed(3)}`, "inference cost"],
    [hbar(b.profitTinybars), "profit (before inference)"],
    [b.outsidePayers, "outside askers"],
    [hbar(b.excludedRelatedPaymentsTinybars), "related payments, excluded"],
  ].map(([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`).join("");
  $("#bookproof").innerHTML = INFO?.topic ? `Rebuild these numbers yourself from the public ledger: <a href="${HS("topic", INFO.topic)}" target="_blank" rel="noopener">HCS topic ${INFO.topic}</a> · agent account <a href="${HS("account", INFO.account)}" target="_blank" rel="noopener">${INFO.account}</a>` : "";
  const related = new Set(b.relatedAccounts || []);
  $("#receipts tbody").innerHTML = rs.map((r) => `<tr class="click" data-id="${r.id}"><td>${esc(r.question)}</td><td class="mono">${r.payer ? esc(r.payer) + (related.has(r.payer) ? ' <span class="tag prev">related</span>' : "") : "–"}</td><td>${r.payouts.length + r.held.length}</td><td class="r">${hbar(r.feeTinybars)}</td><td class="r">${hbar(r.payouts.concat(r.held).reduce((a, p) => a + BigInt(p.tinybars), 0n))}</td></tr>`).join("") || `<tr><td colspan="5">No paid answers yet.</td></tr>`;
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
if (INFO?.account) $("#foot-links").innerHTML = `<a href="${HS("account", INFO.account)}" target="_blank" rel="noopener">Agent account ${INFO.account}</a> · <a href="${HS("topic", INFO.topic)}" target="_blank" rel="noopener">Public books ${INFO.topic}</a>`;
if (INFO?.ask?.priceTinybars) $("#go-pay").textContent = `Ask & pay ${hbar(INFO.ask.priceTinybars)}`;
loadBooks();
route();
