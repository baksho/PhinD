"use strict";
// Owner panel: refresh now, and add an entry. Hidden unless you open the site once with #owner in the address.
// It does nothing without a GitHub token for this repository, so showing it to anyone else gives them nothing:
// the checks and the commits run in GitHub Actions, which only accept requests that carry such a token.
(() => {
  const REPO = "baksho/PhinD", API = "https://api.github.com/repos/" + REPO;
  const KEY = "phind-owner", TOKEN = "phind-token";
  const safe = (f, d) => { try { return f(); } catch { return d; } };
  const token = () => safe(() => sessionStorage.getItem(TOKEN), "") || "";
  const $ = (id) => document.getElementById(id);
  const h = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) k in n && k !== "list" ? (n[k] = v) : n.setAttribute(k, v);
    n.append(...kids.flat().filter((x) => x != null));
    return n;
  };

  const viaHash = location.hash === "#owner";
  if (viaHash) { safe(() => localStorage.setItem(KEY, "1")); history.replaceState(null, "", location.pathname + location.search); }
  if (!safe(() => localStorage.getItem(KEY), null)) return;

  // ---------- GitHub ----------
  const gh = (path, opt = {}) => fetch(API + path, {
    ...opt,
    headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", ...(token() ? { Authorization: "Bearer " + token() } : {}), ...(opt.body ? { "Content-Type": "application/json" } : {}) },
  });
  const dispatch = (file, inputs) => gh(`/actions/workflows/${file}/dispatches`, { method: "POST", body: JSON.stringify({ ref: "main", ...(inputs ? { inputs } : {}) }) });
  const POLL = window.PHIND_POLL_MS || 5000, sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Follow the run that this click started, until it finishes. Returns the finished run.
  async function follow(file, since, say, tries = 180) {
    let run = null;
    for (let i = 0; i < tries; i++) {
      const r = await gh(`/actions/workflows/${file}/runs?event=workflow_dispatch&branch=main&per_page=5`);
      if (r.ok) run = (await r.json()).workflow_runs.find((w) => Date.parse(w.created_at) >= since - 8000) || run;
      if (run) {
        say(run.status === "completed" ? "" : run.status === "queued" ? `${file.replace(".yml", "")}: queued…` : `${file.replace(".yml", "")}: running…`, run);
        if (run.status === "completed") return run;
      }
      await sleep(POLL);
    }
    return run;
  }
  async function whyFailed(run) {
    try {
      const jobs = (await (await gh(`/actions/runs/${run.id}/jobs`)).json()).jobs || [];
      for (const j of jobs) {
        const notes = await (await gh(`/check-runs/${j.id}/annotations`)).json();
        const e = (Array.isArray(notes) ? notes : []).find((n) => n.annotation_level === "failure");
        if (e) return e.message;
      }
    } catch { /* fall through */ }
    return "";
  }

  // ---------- panel ----------
  const dlg = h("dialog", { id: "ownerdlg" });
  const msg = h("p", { id: "omsg", role: "status" });
  const say = (text, run, bad) => { msg.textContent = text || ""; msg.className = bad ? "bad" : ""; if (run) msg.append(" ", h("a", { href: run.html_url, target: "_blank", rel: "noopener noreferrer", textContent: "view run" })); };

  const tok = h("input", { type: "password", id: "otoken", autocomplete: "off", spellcheck: false, placeholder: "github_pat_…" });
  const tokState = h("span", { className: "dim" });
  const refreshTok = () => { tokState.textContent = token() ? "Token set for this tab." : "No token."; };
  const connect = h("button", { type: "button", textContent: "Use token" });
  connect.onclick = async () => {
    const v = tok.value.trim(); if (!v) return;
    safe(() => sessionStorage.setItem(TOKEN, v)); tok.value = ""; refreshTok();
    let r;
    try { r = await gh("/actions/workflows/refresh.yml"); } catch { return say("Could not reach GitHub. Check the connection.", null, true); }
    say(r.ok ? "GitHub accepted the token." : `GitHub refused the token (${r.status}). It needs this repository and the permission Actions: read and write.`, null, !r.ok);
  };
  const forget = h("button", { type: "button", textContent: "Forget token" });
  forget.onclick = () => { safe(() => sessionStorage.removeItem(TOKEN)); refreshTok(); say("Token removed from this tab."); };

  async function start(file, inputs, label) {
    try { await run_(file, inputs, label); } catch { say("Lost the connection to GitHub. The run may still be going; see the Actions tab.", null, true); }
  }
  async function run_(file, inputs, label) {
    if (!token()) return say("Paste a token first.", null, true);
    const since = Date.now(), r = await dispatch(file, inputs);
    if (r.status !== 204) return say(`GitHub refused (${r.status}). ${r.status === 403 || r.status === 404 ? "Check the token's repository and its Actions permission." : ""}`, null, true);
    say(label + ": started…");
    const run = await follow(file, since, say);
    if (!run || run.conclusion !== "success") {
      const why = run ? await whyFailed(run) : "";
      return say(why || `${label} did not finish successfully.`, run, true);
    }
    say(`${label}: done. Waiting for the site to redeploy…`, run);
    // A check that found nothing new changes no file, so no redeploy follows it: give it a short while to appear.
    const dep = await follow("deploy.yml", Date.parse(run.run_started_at || run.created_at), (t, r2) => t && say(`${label}: done. Site ${t.split(": ")[1] || ""}`, r2), file === "refresh.yml" ? 24 : 120);
    if (dep && dep.conclusion === "success") { say("Done and deployed. Reload the page to see it.", dep); if (label === "Add entry") form.reset(); }
    else if (!dep) say(file === "refresh.yml" ? "Done. Nothing changed, so no redeploy was needed." : "Done, but no redeploy was seen. Check the Actions tab.", run);
    else say("Done, but the redeploy failed. Check the Actions tab.", dep, true);
  }

  const refreshBtn = h("button", { type: "button", textContent: "Check everything now" });
  refreshBtn.onclick = () => start("refresh.yml", null, "Check");

  // ---------- the form ----------
  const F = {};
  const field = (key, label, el, hint) => { F[key] = el; el.id = "of-" + key; return h("label", { className: "of" }, h("span", {}, label), el, hint ? h("small", { className: "dim" }, hint) : null); };
  const input = (type = "text", ph = "") => h("input", { type, placeholder: ph, autocomplete: "off" });
  const sel = (opts) => h("select", {}, ...opts.map((o) => h("option", { value: o[0], textContent: o[1] })));
  const confirm = h("input", { type: "checkbox" });
  const items = () => (typeof state !== "undefined" && state.items) || [];

  const cities = h("datalist", { id: "ocities" }), lands = h("datalist", { id: "olands" });
  const fillLists = () => {
    cities.replaceChildren(...[...new Set(items().map((e) => e.city))].sort().map((v) => h("option", { value: v })));
    lands.replaceChildren(...[...new Set(items().map((e) => e.country).filter(Boolean))].sort().map((v) => h("option", { value: v })));
  };
  const type = sel([["lab", "Lab"], ["programme", "Doctoral programme"], ["position", "Position"], ["conference", "Conference"]]);
  const city = input("text"), country = input("text");
  city.setAttribute("list", "ocities"); country.setAttribute("list", "olands");
  const hintGeo = h("small", { className: "dim" });
  const geo = h("div", { className: "ogeo" }, field("region", "Region", sel([["", "Choose…"], ["de", "Germany"], ["eu", "Rest of Europe"], ["mena", "Middle East"], ["na", "North America"], ["apac", "Asia Pacific"], ["other", "Other"]])), field("lat", "Latitude", input("number")), field("lon", "Longitude", input("number")));
  const knownGeo = () => items().find((e) => e.city.toLowerCase() === city.value.trim().toLowerCase() && e.country === country.value.trim() && "lon" in e);
  const knownCountry = () => items().some((e) => e.country === country.value.trim());
  const syncGeo = () => {
    const needsPlace = !knownGeo(), needsRegion = !knownCountry();
    geo.hidden = !(needsPlace || needsRegion);
    F.lat.parentElement.hidden = F.lon.parentElement.hidden = !needsPlace;
    F.region.parentElement.hidden = !needsRegion;
    hintGeo.textContent = city.value && country.value ? (needsPlace ? "New city: give its coordinates." : "Known city: its coordinates are reused.") : "";
  };
  city.oninput = country.oninput = syncGeo;

  const dated = h("div", {}, field("deadline", "Deadline", input("date")), field("deadline_label", "Deadline label", input("text", "Application deadline")), field("opens", "Applications reopen", input("date")));
  const conf = h("div", {}, field("area", "Research area", input("text", "e.g. Machine Learning")), field("start", "Starts", input("date")), field("end", "Ends", input("date")),
    field("abstract_deadline", "Abstract deadline", input("date")), field("paper_deadline", "Full paper deadline", input("date")),
    field("tz", "Time zone of the deadlines", sel([["", "Not stated"], ["AoE", "Anywhere on Earth"], ["ET", "Eastern Time"]])));
  type.onchange = () => { conf.hidden = type.value !== "conference"; dated.hidden = type.value === "conference"; };

  const form = h("form", { id: "oform", noValidate: true },
    field("type", "Type", type), field("name", "Name", input("text")),
    h("div", { className: "orow" }, field("city", "City", city), field("country", "Country", country)), hintGeo, geo,
    field("source", "Official page", input("url", "https://…"), "The organisation's own website. It is read before the entry is added."),
    field("note", "Note", h("textarea", { rows: 2, maxLength: 400, placeholder: "One or two sentences. No email addresses." })),
    dated, conf,
    h("label", { className: "oc" }, confirm, " The website belongs to the organisation itself (needed only when its address is new to the map)"),
    h("button", { type: "submit", textContent: "Add entry" }));
  F.type = type; F.city = city; F.country = country;
  form.onsubmit = (ev) => {
    ev.preventDefault();
    const v = (k) => (F[k].value || "").trim(), o = {};
    for (const k of ["type", "name", "city", "country", "source", "note", "region", "lat", "lon", "deadline", "deadline_label", "opens", "area", "start", "end", "abstract_deadline", "paper_deadline", "tz"]) if (v(k)) o[k] = v(k);
    o.confirm_host = confirm.checked;
    for (const k of ["type", "name", "city", "country", "source", "note"]) if (!o[k]) return say(`Fill in: ${k}.`, null, true);
    if (!/^https:\/\//.test(o.source)) return say("The official page must be an https link.", null, true);
    start("add-entry.yml", { entry: JSON.stringify(o) }, "Add entry");
  };

  dlg.append(
    h("div", { className: "ohead" }, h("h2", {}, "Owner"), h("button", { type: "button", textContent: "Close", onclick: () => dlg.close() })),
    h("p", { className: "dim" }, "Needs a fine-grained GitHub token for ", h("b", {}, REPO), " with the permission ", h("b", {}, "Actions: read and write"), ". It stays in this tab only and is sent only to api.github.com."),
    h("div", { className: "orow" }, tok, connect, forget), tokState,
    h("h2", {}, "Check now"), h("p", { className: "dim" }, "Re-reads every official page, re-dates what it could verify, and opens an issue with what needs a look. Takes a few minutes."), refreshBtn,
    h("h2", {}, "Add an entry"), form, msg, cities, lands);
  document.body.append(dlg);

  const btn = h("button", { type: "button", id: "ownerbtn", textContent: "Owner", title: "Owner tools" });
  btn.onclick = () => { fillLists(); syncGeo(); type.onchange(); refreshTok(); dlg.showModal(); };
  document.querySelector("footer .copy")?.append(" · ", btn);
  if (viaHash) btn.click();
  window.addEventListener("hashchange", () => { if (location.hash === "#owner") { btn.click(); history.replaceState(null, "", location.pathname + location.search); } });
})();
