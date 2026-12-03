"use strict";

/* The Cleaner — static viewer for the clean-pick ledger. */

const $ = (id) => document.getElementById(id);
const state = {
  data: null,
  dayIndex: 0,
  view: "today",
  deferredInstall: null,
  toastTimer: null,
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_LONG = ["January", "February", "March", "April", "May", "June",
                    "July", "August", "September", "October", "November", "December"];

const money = (n) => "£" + Number(n || 0).toFixed(2);
const signedMoney = (n) => {
  const v = Number(n || 0);
  return (v >= 0 ? "+" : "−") + "£" + Math.abs(v).toFixed(2);
};
const stakeText = (n) => {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return "—";
  const v = Number(n);
  if (v === 0) return "—";
  const p = Math.round(v * 100);
  return p < 100 ? p + "p" : money(v);
};
const num = (n, digits = 1) => {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return "—";
  return Number(n).toFixed(digits);
};
const signedNum = (n, digits = 1) => {
  if (n === null || n === undefined) return "—";
  const v = Number(n);
  return (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(digits);
};
const pct = (n, digits = 1) => {
  if (n === null || n === undefined) return "—";
  const v = Number(n);
  return (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(digits) + "%";
};
const dateObj = (iso) => new Date(iso + "T12:00:00Z");
const shortDate = (iso) => {
  const d = dateObj(iso);
  return DAYS[d.getUTCDay()] + " " + d.getUTCDate() + " " + MONTHS[d.getUTCMonth()];
};
const longDate = (iso) => {
  const d = dateObj(iso);
  return WEEKDAYS[d.getUTCDay()] + ", " + d.getUTCDate() + " " +
    MONTH_LONG[d.getUTCMonth()] + " " + d.getUTCFullYear();
};
const monthLabel = (ym) => {
  const [y, m] = ym.split("-");
  return MONTHS[Number(m) - 1] + " " + y.slice(2);
};
const ordinal = (n) => {
  const v = Number(n);
  const s = ["th", "st", "nd", "rd"], mod = v % 100;
  return v + (s[(mod - 20) % 10] || s[mod] || s[0]);
};
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
}[c]));
const isGood = (v) => Number(v) >= 0;
const tone = (el, value, goodClass = "good", badClass = "bad") => {
  if (!el) return;
  el.classList.remove(goodClass, badClass);
  if (value === null || value === undefined) return;
  el.classList.add(Number(value) >= 0 ? goodClass : badClass);
};

async function fetchData() {
  const res = await fetch("data/cleaner.json?ts=" + Date.now(), { cache: "no-store" });
  if (!res.ok) throw new Error("Sheet request failed: HTTP " + res.status);
  const data = await res.json();
  if (!data || !Array.isArray(data.days) || !data.days.length || !data.season) {
    throw new Error("The sheet is empty or malformed");
  }
  return data;
}

function showError(message) {
  $("picks").innerHTML = '<div class="err">' + esc(message) + '</div>';
}

function setView(view, scroll = true) {
  if (view !== "today" && view !== "run") view = "today";
  state.view = view;
  $("todayTab").classList.toggle("on", view === "today");
  $("runTab").classList.toggle("on", view === "run");
  $("todayView").hidden = view !== "today";
  $("runView").hidden = view !== "run";
  if (view === "run" && state.data) renderRun();
  if (scroll) window.scrollTo({ top: 0, behavior: "smooth" });
  try {
    history.replaceState(null, "", view === "run" ? "#run" : "#day");
  } catch (_) { /* file:// */ }
}

function selectDay(iso) {
  if (!state.data) return;
  let index = state.data.days.findIndex((d) => d.date === iso);
  if (index < 0) index = state.data.days.length - 1;
  state.dayIndex = index;
  renderDay();
}

function moveDay(delta) {
  if (!state.data) return;
  const next = Math.max(0, Math.min(state.data.days.length - 1, state.dayIndex + delta));
  if (next !== state.dayIndex) selectDay(state.data.days[next].date);
}

function renderSeason() {
  const s = state.data.season;
  $("bank").textContent = money(s.bank_end);
  $("bankSub").textContent = money(s.bank_start) + " start · 0.5% per bet";
  $("seasonPl").textContent = signedMoney(s.profit);
  tone($("seasonPl"), s.profit);
  $("seasonBets").textContent = String(s.bets);
  $("seasonStrike").textContent = num(s.strike, 1) + "%";
  $("seasonRoi").textContent = pct(s.flat_roi, 1);
  tone($("seasonRoi"), s.flat_roi);
  document.title = "The Cleaner · " + shortDate(state.data.latest);
}

function renderDay() {
  if (!state.data) return;
  const day = state.data.days[state.dayIndex];
  if (!day) return;

  $("dateInput").min = state.data.days[0].date;
  $("dateInput").max = state.data.days[state.data.days.length - 1].date;
  $("dateInput").value = day.date;
  $("prevDay").disabled = state.dayIndex === 0;
  $("nextDay").disabled = state.dayIndex === state.data.days.length - 1;
  $("latestBtn").disabled = state.dayIndex === state.data.days.length - 1;

  $("dayKicker").textContent = longDate(day.date);
  document.title = "The Cleaner · " + shortDate(day.date);
  const n = day.picks.length;
  $("dayTitle").textContent = n
    ? `${n} clean pick${n === 1 ? "" : "s"}`
    : "No clean picks";

  const moneyBits = [];
  if (day.pending > 0) {
    if (day.bets > 0) {
      moneyBits.push(`<span class="${isGood(day.profit) ? "good" : "bad"}">${signedMoney(day.profit)}</span>`);
      moneyBits.push(`<small>${day.pending} to run</small>`);
    } else {
      moneyBits.push("<span>Awaiting</span>");
      moneyBits.push(`<small>${day.pending} to run</small>`);
    }
  } else if (day.bets > 0) {
    moneyBits.push(`<span class="${isGood(day.profit) ? "good" : "bad"}">${signedMoney(day.profit)}</span>`);
    moneyBits.push(`<small>${day.bets} settled · bank ${money(day.bank_end)}</small>`);
  } else if (day.voids > 0) {
    moneyBits.push("<span>Void</span>");
    moneyBits.push("<small>non-runner</small>");
  } else {
    moneyBits.push("<span>No bet</span>");
    moneyBits.push(`<small>bank ${money(day.bank_end)}</small>`);
  }
  $("dayMoney").innerHTML = moneyBits.join("");

  $("picksHint").textContent = "Win only · 0.5% of bank";

  const box = $("picks");
  if (!n) {
    const s = day.scan;
    box.innerHTML = `<div class="empty">
      <div class="empty-mark">✓</div>
      <h3>Sitting it out</h3>
      <p>The Grail's No.1 did not pass the non-handicap, novice and conditions filters. Sitting out is part of the system.</p>
      <div class="funnel">
        <span><b>${s.races}</b> races</span>
        <span><b>${s.nonhcp}</b> non-hcp</span>
        <span><b>${s.clean}</b> clean</span>
      </div>
    </div>`;
  } else {
    box.innerHTML = day.picks.map(pickHTML).join("");
  }

  const note = $("dayNote");
  const latest = day.date === state.data.latest;
  if (day.pending > 0) {
    note.innerHTML = `<div class="note"><span class="dot"></span><span>Morning/current prices, not guaranteed. Stakes are <b>0.5% of the rolling bank</b> after the last settled result${latest ? "" : " on this sheet"}.</span></div>`;
  } else if (day.bets > 0) {
    note.innerHTML = `<div class="note"><span class="dot"></span><span>Settled from the Grail result. Bank after this day: <b>${money(day.bank_end)}</b>.</span></div>`;
  } else if (day.voids > 0) {
    note.innerHTML = `<div class="note"><span class="dot"></span><span>The only qualifier was a non-runner — stake void, bank unchanged at <b>${money(day.bank_end)}</b>.</span></div>`;
  } else {
    note.innerHTML = `<div class="note"><span class="dot"></span><span>No bet. The bank stays at <b>${money(day.bank_end)}</b>.</span></div>`;
  }
  if (day.picks.some((p) => p.value)) {
    note.innerHTML += '<div class="note"><span class="dot"></span><span><b>VALUE</b> = the Grail No.1 is not the forecast favourite.</span></div>';
  }
}

function pickHTML(p) {
  const statusLabel = {
    pending: "To run",
    won: "Won",
    lost: "Lost",
    void: "Void",
  }[p.status] || p.status;
  const badges = [];
  if (p.value) badges.push('<span class="badge value" title="Grail No.1 is not the betting-forecast favourite">Value</span>');
  if (p.stars === 5) badges.push('<span class="badge star" title="Five Timeform stars">5★</span>');
  badges.push(`<span class="badge ${p.status}">${statusLabel}</span>`);

  const stake = p.status === "void" ? "—" : stakeText(p.stake);
  const gap = p.gap === null || p.gap === undefined ? "—" : signedNum(p.gap, 1);
  const people = [p.jockey, p.trainer].filter(Boolean).join(" · ");

  let result;
  if (p.status === "pending") {
    result = `<span>Back to win · to run</span><span class="money">${stakeText(p.stake)}</span>`;
  } else if (p.status === "won") {
    result = `<span>Won${p.pos ? " · finished " + ordinal(p.pos) : ""}</span><span class="money good">${signedMoney(p.profit)}</span>`;
  } else if (p.status === "lost") {
    const finish = p.pos ? (p.res === "PLACE" ? "Placed " + ordinal(p.pos) : "Finished " + ordinal(p.pos)) : "Unplaced";
    result = `<span>${finish} · no return</span><span class="money bad">${signedMoney(p.profit)}</span>`;
  } else {
    result = `<span>Non-runner · stake void</span><span class="money">—</span>`;
  }

  return `<article class="pick ${p.status}">
    <div class="pick-top">
      <div class="when"><b>${esc(p.time)}</b><span>${esc(p.meeting)}</span></div>
      <div class="badges">${badges.join("")}</div>
    </div>
    <div class="horse-row">
      <h2 class="horse">${esc(p.horse)}</h2>
      <span class="odds num">${esc(p.odds)}</span>
    </div>
    <p class="race">${esc(p.race)}</p>
    <div class="pick-meta">
      <div><span>Stake</span><b>${stake}</b></div>
      <div><span>Grail score</span><b>${num(p.score, 1)}</b></div>
      <div><span>Gap to No.2</span><b>${gap}</b></div>
    </div>
    <div class="people"><span>Jockey / trainer</span><b>${esc(people || "—")}</b></div>
    <div class="resultline">${result}</div>
  </article>`;
}

function renderRun() {
  if (!state.data) return;
  const s = state.data.season;
  const growth = s.bank_start ? (s.bank_end - s.bank_start) / s.bank_start * 100 : 0;
  const from = s.first_bet || s.first_day;
  const to = s.last_bet || s.last_day;
  $("runKicker").textContent = `The run · ${shortDate(from)} – ${shortDate(to)}`;
  $("runBig").textContent = pct(growth, 1);
  $("runSub").innerHTML = `<b>${money(s.bank_start)} → ${money(s.bank_end)}</b> from ${s.bets} win-only bets. Flat 5p: <b>${signedMoney(s.flat_profit)}</b> at ${pct(s.flat_roi, 1)} ROI.`;
  $("runBank").textContent = money(s.bank_end);
  $("runBets").textContent = String(s.bets);
  $("runWins").textContent = String(s.wins);
  $("runLast").textContent = s.last_bet ? shortDate(s.last_bet) : "—";

  const grid = [
    ["Flat 5p ROI", pct(s.flat_roi, 1), "the clean edge", isGood(s.flat_roi)],
    ["Turnover ROI", pct(s.roi, 1), "on 0.5% stakes", isGood(s.roi)],
    ["Strike", num(s.strike, 1) + "%", `${s.wins} of ${s.bets}`, true],
    ["Max drawdown", pct(s.max_drawdown_pct, 1), `peak ${money(s.peak)}`, false],
    ["Losing run", String(s.max_losing_run), "no ladder to save it", false],
    ["Bank low", money(s.low), "worst point", true],
  ];
  $("statGrid").innerHTML = grid.map(([label, value, sub, good]) => {
    const cls = label === "Max drawdown" || label === "Losing run" ? "" : (good ? "good" : "bad");
    return `<div class="stat"><span>${esc(label)}</span><b class="${cls}">${esc(value)}</b><small>${esc(sub)}</small></div>`;
  }).join("");

  renderChart();
  renderMonths();
  renderRecent();
}

function renderChart() {
  const points = state.data.equity || [];
  if (points.length < 2) {
    $("chartWrap").innerHTML = '<div class="err">Not enough settled data for a chart yet.</div>';
    return;
  }

  const W = 400, H = 180;
  const padL = 34, padR = 15, padT = 14, padB = 28;
  const values = points.map((p) => Number(p.bank));
  const start = state.data.season.bank_start;
  let lo = Math.min(start, ...values);
  let hi = Math.max(start, ...values);
  if (hi - lo < 1) { hi += 0.5; lo -= 0.5; }
  const span = hi - lo;
  lo = Math.max(0, lo - span * 0.08);
  hi = hi + span * 0.11;

  const x = (i) => padL + (i / (points.length - 1)) * (W - padL - padR);
  const y = (v) => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);

  const line = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(2)},${y(Number(p.bank)).toFixed(2)}`).join(" ");
  const area = `${line} L${x(points.length - 1).toFixed(2)},${(H - padB).toFixed(2)} L${x(0).toFixed(2)},${(H - padB).toFixed(2)} Z`;
  const startY = y(start);
  const end = points[points.length - 1];
  const endY = y(Number(end.bank));

  const grid = [0.25, 0.5, 0.75].map((f) => {
    const gy = padT + f * (H - padT - padB);
    return `<line class="axis" x1="${padL}" x2="${W - padR}" y1="${gy.toFixed(1)}" y2="${gy.toFixed(1)}"/>`;
  }).join("");

  const labels = `
    <text x="1" y="${(padT + 4).toFixed(1)}">${money(hi)}</text>
    <text x="1" y="${(H - padB + 3).toFixed(1)}">${money(lo)}</text>
    <text x="${padL}" y="${H - 8}">${shortDate(points[0].date)}</text>
    <text x="${W - padR}" y="${H - 8}" text-anchor="end">${shortDate(end.date)}</text>
    <text x="${padL + 3}" y="${(startY - 5).toFixed(1)}" class="startlabel">£10 start</text>`;

  $("chartWrap").innerHTML = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Rolling bank from ${money(start)} to ${money(end.bank)}">
    <defs><linearGradient id="areaFill" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#c9f65b" stop-opacity=".55"/>
      <stop offset="100%" stop-color="#c9f65b" stop-opacity=".04"/>
    </linearGradient></defs>
    ${grid}
    <line class="axis" x1="${padL}" x2="${W - padR}" y1="${startY.toFixed(1)}" y2="${startY.toFixed(1)}"/>
    <path class="area" d="${area}"/>
    <path class="line" d="${line}"/>
    <circle class="startdot" cx="${x(0).toFixed(1)}" cy="${startY.toFixed(1)}" r="2.4"/>
    <circle class="enddot" cx="${x(points.length - 1).toFixed(1)}" cy="${endY.toFixed(1)}" r="3.4"/>
    <text class="endlabel" x="${(x(points.length - 1) - 5).toFixed(1)}" y="${(endY - 9).toFixed(1)}" text-anchor="end">${money(end.bank)}</text>
    ${labels}
  </svg>`;
}

function renderMonths() {
  const months = state.data.season.months || [];
  if (!months.length) {
    $("monthWrap").innerHTML = '<div class="err">No settled months yet.</div>';
    return;
  }
  const total = months.reduce((acc, m) => ({ bets: acc.bets + m.bets, profit: acc.profit + m.profit }), { bets: 0, profit: 0 });
  const positive = months.filter((m) => m.profit > 0).length;
  $("monthSummary").textContent = `${positive} of ${months.length} positive`;
  const rows = months.map((m) => `<tr>
    <td class="m">${monthLabel(m.month)}</td>
    <td class="bets">${m.bets}</td>
    <td class="${isGood(m.profit) ? "good" : "bad"}">${signedMoney(m.profit)}</td>
    <td class="${isGood(m.roi) ? "good" : "bad"}">${pct(m.roi, 1)}</td>
  </tr>`).join("");
  $("monthWrap").innerHTML = `<table class="months">
    <thead><tr><th>Month</th><th>Bets</th><th>P/L</th><th>ROI</th></tr></thead>
    <tbody>${rows}<tr class="total"><td class="m">Season</td><td>${total.bets}</td><td class="${isGood(total.profit) ? "good" : "bad"}">${signedMoney(total.profit)}</td><td class="${isGood(total.profit) ? "good" : "bad"}">${pct(state.data.season.roi, 1)}</td></tr></tbody>
  </table>`;
}

function renderRecent() {
  const recent = state.data.season.recent || [];
  if (!recent.length) {
    $("recentWrap").innerHTML = '<div class="err">No settled picks yet.</div>';
    return;
  }
  $("recentWrap").innerHTML = recent.map((p) => {
    const won = p.status === "won";
    return `<div class="recentrow">
      <div class="recentdate">${shortDate(p.date).replace(/^\w+ /, "")}</div>
      <div class="recentwho"><b>${esc(p.horse)}</b><span>${esc(p.time)} ${esc(p.meeting)} · ${esc(p.odds)}</span></div>
      <div class="recentres ${won ? "good" : "bad"}">${won ? "Won" : "Lost"}<small>${signedMoney(p.profit)}</small></div>
    </div>`;
  }).join("");
}

function toast(message) {
  const el = $("toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => el.classList.remove("show"), 2400);
}

async function refresh() {
  const btn = $("refreshBtn");
  if (btn.classList.contains("spin")) return;
  btn.classList.add("spin");
  btn.disabled = true;
  const wasLatest = state.data
    ? state.dayIndex === state.data.days.length - 1
    : true;
  const selected = state.data?.days[state.dayIndex]?.date;
  try {
    const data = await fetchData();
    state.data = data;
    const existing = data.days.findIndex((d) => d.date === selected);
    state.dayIndex = wasLatest || existing < 0 ? data.days.length - 1 : existing;
    renderSeason();
    renderDay();
    renderRun();
    $("updated").textContent = "updated " + data.generated.replace("T", " ").slice(0, 16);
    toast("Sheet refreshed");
  } catch (err) {
    toast("Could not refresh — showing saved sheet");
    console.warn(err);
  } finally {
    btn.classList.remove("spin");
    btn.disabled = false;
  }
}

function nearestDay(iso) {
  if (!state.data) return null;
  const target = Date.parse(iso + "T00:00:00Z");
  if (Number.isNaN(target)) return null;
  let best = null, bestDiff = Infinity;
  for (const d of state.data.days) {
    const diff = Math.abs(Date.parse(d.date + "T00:00:00Z") - target);
    if (diff < bestDiff) { best = d; bestDiff = diff; }
  }
  return best;
}

function wireEvents() {
  $("todayTab").addEventListener("click", () => setView("today"));
  $("runTab").addEventListener("click", () => setView("run"));
  $("prevDay").addEventListener("click", () => moveDay(-1));
  $("nextDay").addEventListener("click", () => moveDay(1));
  $("latestBtn").addEventListener("click", () => {
    if (state.data) selectDay(state.data.latest);
  });
  $("dateInput").addEventListener("change", (event) => {
    const value = event.target.value;
    if (!state.data) return;
    const exact = state.data.days.find((d) => d.date === value);
    if (exact) {
      selectDay(exact.date);
    } else {
      const near = nearestDay(value);
      if (near) {
        toast(`No sheet for ${value} — showing ${shortDate(near.date)}`);
        selectDay(near.date);
      }
    }
  });
  $("refreshBtn").addEventListener("click", refresh);

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    state.deferredInstall = event;
    $("installBtn").hidden = false;
  });
  $("installBtn").addEventListener("click", async () => {
    if (!state.deferredInstall) return;
    state.deferredInstall.prompt();
    await state.deferredInstall.userChoice;
    state.deferredInstall = null;
    $("installBtn").hidden = true;
  });
  window.addEventListener("appinstalled", () => {
    state.deferredInstall = null;
    $("installBtn").hidden = true;
  });
}

async function boot() {
  wireEvents();
  try {
    const data = await fetchData();
    state.data = data;
    state.dayIndex = data.days.length - 1;
    renderSeason();
    renderDay();
    renderRun();
    $("updated").textContent = "updated " + data.generated.replace("T", " ").slice(0, 16);
    if (location.hash === "#run") setView("run", false);
  } catch (err) {
    console.error(err);
    showError("Could not load the clean sheet. Run the data builder, then refresh.");
  }

  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    navigator.serviceWorker.register("sw.js").catch((err) => console.warn("SW:", err));
  }
}

boot();
