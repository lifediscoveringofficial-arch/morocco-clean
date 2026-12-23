// Maroc Propre : logique de l'interface
{
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const store = MP.store;

  // ---------- langue ----------
  let lang = "fr";
  const nav = (navigator.language || "").slice(0, 2);
  try { lang = localStorage.getItem("mp_lang") || (["ar", "en", "fr"].includes(nav) ? nav : "fr"); } catch (e) { lang = ["ar", "en", "fr"].includes(nav) ? nav : "fr"; }
  if (!MP.I18N[lang]) lang = "fr";
  const LOC = { fr: "fr-FR", en: "en-GB", ar: "ar-MA" };
  const t = (k, vars) => {
    let s = (MP.I18N[lang] && MP.I18N[lang][k]) || MP.I18N.fr[k] || k;
    if (vars) for (const v in vars) s = s.replace("{" + v + "}", vars[v]);
    return s;
  };
  const cityById = Object.fromEntries(MP.CITIES.map((c) => [c[0], c]));
  const cityName = (id) => { const c = cityById[id]; if (c) return lang === "ar" ? c[2] : c[1]; return lang === "ar" ? MP.OTHER[2] : MP.OTHER[1]; };
  const catName = (c) => t("cat_" + c);
  const fmtDate = (iso) => {
    const d = new Date(iso);
    if (isNaN(d)) return "";
    return d.toLocaleDateString(LOC[lang], { day: "numeric", month: "long", year: "numeric" });
  };
  const days = (a, b) => Math.max(0, Math.round((new Date(b) - new Date(a)) / 864e5));
  const nf = (n) => n.toLocaleString(LOC[lang]);

  function applyLang() {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    document.title = t("brand");
    document.querySelectorAll("[data-t]").forEach((el) => { el.textContent = t(el.dataset.t); });
    $("r-desc").placeholder = t("description_ph");
    $("lang").value = lang;
    $("map").setAttribute("aria-label", t("nav_map"));
    $("f-cat").setAttribute("aria-label", t("category"));
    $("lang").setAttribute("aria-label", t("lang_switch"));
    fillCatSelect();
    fillCitySelect();
    renderCats();
    renderAll();
    if (typeof map !== "undefined") map.fire("zoomend");
    if (rmap) rmap.fire("zoomend");
  }
  $("lang").addEventListener("change", (e) => {
    lang = e.target.value;
    try { localStorage.setItem("mp_lang", lang); } catch (e) { /* ignore */ }
    applyLang();
    if (current) openSheet(current.id);
  });

  // ---------- messages ----------
  let toastTimer;
  function toast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
  }
  function dialog(html, buttons) {
    return new Promise((resolve) => {
      const box = $("dlg"), inner = $("dlg-in");
      inner.innerHTML = html + '<div class="actions">' + buttons.map((b, i) => `<button type="button" class="btn ${b.cls || ""}" data-i="${i}">${esc(b.label)}</button>`).join("") + "</div>";
      box.hidden = false;
      const done = (v) => { box.hidden = true; box.onclick = null; resolve(v); };
      box.onclick = (e) => {
        const b = e.target.closest("button[data-i]");
        if (b) done(buttons[+b.dataset.i].value);
        else if (e.target === box) done(null);
      };
      const first = inner.querySelector("button"); if (first) first.focus();
    });
  }
  function errMsg(e) {
    if (e instanceof store.RateError) return t("err_rate");
    if (e && e.message === "storage") return t("err_storage");
    return t("err_generic");
  }

  // ---------- données ----------
  let reports = [];
  let loaded = false;
  async function load() {
    try {
      reports = await store.list();
      loaded = true;
      $("maploading").hidden = true;
    } catch (e) {
      console.error(e);
      $("maploading").textContent = t("load_error");
    }
    renderAll();
  }

  // ---------- carte principale ----------
  const MA_CENTER = [29.2, -8.6];
  const tiles = {
    plan: () => L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }),
    sat: () => L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, attribution: "Imagerie © Esri" })
  };
  // Si les tuiles ne se chargent pas (hors ligne, page intégrée), on dessine un fond simple.
  function addBase(map, kind) {
    let ok = 0, bad = 0, fallback = null;
    const layer = tiles[kind]();
    layer.on("tileload", () => { ok++; });
    layer.on("tileerror", () => {
      bad++;
      if (bad >= 3 && ok === 0 && !fallback) {
        fallback = L.layerGroup([
          L.polygon(MP.shape.map(([x, y]) => [y, x]), { color: "#8a9aa6", weight: 1.5, fillColor: "#f3efe6", fillOpacity: 1, interactive: false })
        ]);
        for (const c of MP.CITIES) {
          L.circleMarker([c[3], c[4]], { radius: 2.5, color: "#8a9aa6", weight: 1, fillOpacity: 1, interactive: false })
            .bindTooltip(c[lang === "ar" ? 2 : 1], { permanent: true, direction: "right", className: "citylabel", offset: [4, 0] })
            .addTo(fallback);
        }
        fallback.addTo(map);
        fallback.eachLayer((l) => l.bringToBack && l.bringToBack());
      }
    });
    layer.addTo(map);
    // Sur le fond satellite, on affiche nos propres noms de villes.
    let names = null;
    if (kind === "sat") {
      names = L.layerGroup();
      const draw = () => {
        names.clearLayers();
        const z = map.getZoom();
        if (z > 12) return;
        for (const c of MP.CITIES) {
          if (z < 7 && !BIG.includes(c[0])) continue;
          L.tooltip({ permanent: true, direction: "center", className: "satlabel", interactive: false })
            .setLatLng([c[3], c[4]]).setContent(esc(c[lang === "ar" ? 2 : 1])).addTo(names);
        }
      };
      draw(); names.addTo(map); map.on("zoomend", draw);
      names.off = () => map.off("zoomend", draw);
    }
    return { remove: () => { map.removeLayer(layer); if (fallback) map.removeLayer(fallback); if (names) { names.off(); map.removeLayer(names); } } };
  }
  const BIG = ["casablanca", "rabat", "marrakech", "fes", "tanger", "agadir", "meknes", "oujda", "kenitra", "tetouan", "laayoune", "dakhla", "nador", "beni-mellal", "eljadida", "errachidia", "ouarzazate", "guelmim", "smara", "safi", "essaouira", "alhoceima"];

  const map = L.map("map", { zoomControl: false, preferCanvas: true, worldCopyJump: false, minZoom: 4 }).setView(MA_CENTER, 5);
  const MA_BOUNDS = L.latLngBounds(MP.shape.map(([x, y]) => [y, x]));
  map.fitBounds(MA_BOUNDS, { padding: [10, 10] });
  L.control.zoom({ position: "bottomright" }).addTo(map);
  let base = addBase(map, "sat");
  $("layers").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    $("layers").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    base.remove(); base = addBase(map, b.dataset.v);
  });
  const dots = L.layerGroup().addTo(map);
  let fStatus = "open", fCat = "";
  $("f-status").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    fStatus = b.dataset.v;
    $("f-status").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    renderMap();
  });
  $("f-cat").addEventListener("change", (e) => { fCat = e.target.value; renderMap(); });
  function fillCatSelect() {
    $("f-cat").innerHTML = `<option value="">${esc(t("all_categories"))}</option>` + MP.CATEGORIES.map((c) => `<option value="${c}">${esc(catName(c))}</option>`).join("");
    $("f-cat").value = fCat;
  }

  function renderMap() {
    dots.clearLayers();
    const list = reports.filter((r) => (fStatus === "all" || r.status === fStatus) && (!fCat || r.category === fCat));
    // les points rouges par-dessus les verts
    list.sort((a, b) => (a.status === "open") - (b.status === "open"));
    for (const r of list) {
      const open = r.status === "open";
      L.circleMarker([r.lat, r.lng], {
        radius: open ? 7 : 6, weight: 2, color: "#fff",
        fillColor: open ? "#d7262e" : "#0a8a46", fillOpacity: 0.95
      }).on("click", () => go("s-" + r.id)).addTo(dots);
    }
    const total = reports.length, done = reports.filter((r) => r.status === "resolved").length;
    $("stats").innerHTML =
      `<div><b>${nf(total)}</b><span>${esc(t("stat_total"))}</span></div>` +
      `<div class="r"><b>${nf(total - done)}</b><span>${esc(t("stat_open"))}</span></div>` +
      `<div class="g"><b>${total ? Math.round(done * 100 / total) : 0}%</b><span>${esc(t("stat_done"))}</span></div>`;
  }

  // ---------- classement ----------
  let rankSort = "count";
  const MIN_FOR_RATE = 5;
  $("rank-sort").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    rankSort = b.dataset.v;
    $("rank-sort").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    renderRank();
  });
  function renderRank() {
    const agg = {};
    for (const r of reports) {
      const a = agg[r.city] || (agg[r.city] = { city: r.city, total: 0, done: 0 });
      a.total++; if (r.status === "resolved") a.done++;
    }
    let rows = Object.values(agg).map((a) => ({ ...a, rate: a.total ? a.done / a.total : 0 }));
    const total = reports.length, done = reports.filter((r) => r.status === "resolved").length;
    $("national").innerHTML =
      `<div><b>${nf(total)}</b><span>${esc(t("rank_col_total"))}</span></div>` +
      `<div class="g"><b>${nf(done)}</b><span>${esc(t("rank_col_done"))}</span></div>` +
      `<div class="g"><b>${total ? Math.round(done * 100 / total) : 0}%</b><span>${esc(t("rank_col_rate"))}</span></div>`;
    if (rankSort === "rate") {
      rows = rows.filter((a) => a.total >= MIN_FOR_RATE).sort((a, b) => b.rate - a.rate || b.total - a.total);
      $("rank-note").textContent = t("rank_min", { n: MIN_FOR_RATE });
    } else {
      rows.sort((a, b) => b.total - a.total || b.rate - a.rate);
      $("rank-note").textContent = "";
    }
    const max = Math.max(1, ...rows.map((a) => a.total));
    $("ranklist").innerHTML = rows.length ? rows.map((a, i) => `
      <li data-city="${esc(a.city)}" tabindex="0">
        <span class="n">${i + 1}</span>
        <span class="c">${esc(cityName(a.city))}</span>
        <span class="p">${Math.round(a.rate * 100)}%</span>
        <span class="bars">
          <span class="bar t"><i style="width:${(a.total / max * 100).toFixed(1)}%"></i></span>
          <span class="bar d"><i style="width:${(a.done / max * 100).toFixed(1)}%"></i></span>
        </span>
        <span class="k">${nf(a.total)} ${esc(t("stat_total"))} · ${nf(a.done)} ${esc(t("stat_done"))}</span>
      </li>`).join("") : `<li class="empty">${esc(t("rank_empty"))}</li>`;
  }
  function openCity(id) {
    const c = cityById[id];
    go("carte");
    if (c) setTimeout(() => map.setView([c[3], c[4]], 12), 50);
  }
  $("ranklist").addEventListener("click", (e) => { const li = e.target.closest("li[data-city]"); if (li) openCity(li.dataset.city); });
  $("ranklist").addEventListener("keydown", (e) => { if (e.key === "Enter") { const li = e.target.closest("li[data-city]"); if (li) openCity(li.dataset.city); } });

  function renderAll() {
    renderMap();
    renderRank();
  }

  // ---------- outils de position ----------
  const dist = (a, b) => {
    const R = 6371000, toR = Math.PI / 180;
    const dLat = (b.lat - a.lat) * toR, dLng = (b.lng - a.lng) * toR;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  };
  const inMorocco = (p) => p.lat > 20.7 && p.lat < 36.0 && p.lng > -17.2 && p.lng < -0.95;
  function nearestCity(p) {
    let best = null, bd = Infinity;
    for (const c of MP.CITIES) { const d = dist(p, { lat: c[3], lng: c[4] }); if (d < bd) { bd = d; best = c[0]; } }
    return bd <= 30000 ? best : "autre";
  }
  function locate(timeout = 10000) {
    return new Promise((ok, ko) => {
      if (!navigator.geolocation) return ko(new Error("geo"));
      navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }), ko, { enableHighAccuracy: true, timeout, maximumAge: 60000 });
    });
  }
  const pinIcon = L.divIcon({
    className: "pin", iconSize: [30, 42], iconAnchor: [15, 41],
    html: '<svg viewBox="0 0 30 42"><path d="M15 1C7.3 1 1 7.2 1 14.9 1 25.3 15 41 15 41s14-15.7 14-26.1C29 7.2 22.7 1 15 1z" fill="#c1272d"/><circle cx="15" cy="15" r="5.5" fill="#fff"/></svg>'
  });

  // ---------- formulaire de signalement ----------
  let editor = null, takenAt = null, dateFromPhoto = false, point = null, devicePos = null, rCat = "", rCityTouched = false;
  let rmap = null, rmarker = null, rbase = null;

  function ensureMiniMap() {
    if (rmap) { setTimeout(() => rmap.invalidateSize(), 60); return; }
    rmap = L.map("r-map", { zoomControl: true, preferCanvas: true }).setView(MA_CENTER, 5);
    rbase = addBase(rmap, "sat");
    rmap.on("click", (e) => setPoint({ lat: e.latlng.lat, lng: e.latlng.lng }, true));
    setTimeout(() => rmap.invalidateSize(), 60);
  }
  function setPoint(p, keepZoom) {
    point = { lat: p.lat, lng: p.lng };
    if (!rmarker) {
      rmarker = L.marker([p.lat, p.lng], { draggable: true, icon: pinIcon, autoPan: true }).addTo(rmap);
      rmarker.on("dragend", () => { const ll = rmarker.getLatLng(); setPoint({ lat: ll.lat, lng: ll.lng }, true); });
    } else rmarker.setLatLng([p.lat, p.lng]);
    if (!keepZoom) rmap.setView([p.lat, p.lng], 17);
    if (!rCityTouched) $("r-city").value = nearestCity(point);
  }
  function fillCitySelect() {
    const v = $("r-city").value;
    const sorted = [...MP.CITIES].sort((a, b) => (lang === "ar" ? a[2] : a[1]).localeCompare(lang === "ar" ? b[2] : b[1], lang));
    $("r-city").innerHTML = sorted.map((c) => `<option value="${c[0]}">${esc(lang === "ar" ? c[2] : c[1])}</option>`).join("") +
      `<option value="autre">${esc(cityName("autre"))}</option>`;
    $("r-city").value = v || "casablanca";
  }
  $("r-city").addEventListener("change", () => { rCityTouched = true; });
  function renderCats() {
    $("r-cats").innerHTML = MP.CATEGORIES.map((c) => `<button type="button" data-v="${c}" class="${c === rCat ? "on" : ""}">${esc(catName(c))}</button>`).join("");
  }
  $("r-cats").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; rCat = b.dataset.v; renderCats(); });

  function showDate() {
    $("r-date").innerHTML = takenAt ? `${esc(t("photo_date"))} <b>${esc(fmtDate(takenAt))}</b> <small>(${esc(t(dateFromPhoto ? "date_from_photo" : "date_now"))})</small>` : "";
  }
  async function onPhoto(file) {
    if (!file) return;
    try {
      editor = await MP.photo.open(file);
    } catch (e) {
      console.error(e); toast(t("err_photo")); return;
    }
    dateFromPhoto = !!editor.meta.takenAt;
    takenAt = (editor.meta.takenAt || new Date()).toISOString();
    $("r-canvas").innerHTML = ""; $("r-canvas").appendChild(editor.canvas);
    editor.canvas.addEventListener("blurchange", () => { $("r-undo").disabled = !editor.canUndo(); });
    $("r-undo").disabled = true;
    $("r-pick").hidden = true; $("r-editor").hidden = false;
    showDate();
    if (editor.meta.gps && inMorocco(editor.meta.gps)) {
      setPoint(editor.meta.gps);
      $("r-placehint").textContent = t("place_from_photo") + " " + t("place_hint");
    } else if (!point) {
      tryGeo(false);
    }
  }
  $("r-cam").addEventListener("change", (e) => { onPhoto(e.target.files[0]); e.target.value = ""; });
  $("r-file").addEventListener("change", (e) => { onPhoto(e.target.files[0]); e.target.value = ""; });
  $("r-undo").addEventListener("click", () => editor && editor.undo());
  $("r-change").addEventListener("click", () => { $("r-pick").hidden = false; $("r-editor").hidden = true; editor = null; takenAt = null; });

  async function tryGeo(loud) {
    if (loud) toast(t("locating"));
    try {
      devicePos = await locate();
      if (inMorocco(devicePos)) { setPoint(devicePos); return devicePos; }
      if (loud) toast(t("outside"));
    } catch (e) {
      if (loud) toast(t("geo_denied"));
    }
    return null;
  }
  $("r-geo").addEventListener("click", () => tryGeo(true));

  function resetForm() {
    editor = null; takenAt = null; point = null; rCat = ""; rCityTouched = false; devicePos = null;
    $("r-desc").value = "";
    $("r-pick").hidden = false; $("r-editor").hidden = true; $("r-canvas").innerHTML = "";
    $("r-placehint").textContent = t("place_hint");
    if (rmarker) { rmap.removeLayer(rmarker); rmarker = null; }
    if (rmap) rmap.setView(MA_CENTER, 5);
    renderCats();
  }

  let sending = false;
  $("rform").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (sending) return;
    if (!editor) { toast(t("need_photo")); $("r-pick").scrollIntoView({ block: "center" }); return; }
    if (!point) { toast(t("need_place")); $("r-map").scrollIntoView({ block: "center" }); return; }
    if (!inMorocco(point)) { toast(t("outside")); return; }
    if (!rCat) { toast(t("need_category")); $("r-cats").scrollIntoView({ block: "center" }); return; }
    // doublon tout proche ?
    const near = reports.find((r) => r.status === "open" && r.category === rCat && dist(r, point) < 40);
    if (near) {
      const v = await dialog(`<h3>${esc(t("dup_title"))}</h3><p>${esc(t("dup_text"))}</p>`, [
        { label: t("dup_see"), value: "see", cls: "primary" },
        { label: t("dup_continue"), value: "go" },
        { label: t("cancel"), value: null, cls: "ghost" }
      ]);
      if (v === "see") { go("s-" + near.id); return; }
      if (v !== "go") return;
    }
    sending = true;
    const btn = $("r-send"); btn.disabled = true; btn.textContent = t("sending");
    try {
      if (!devicePos) { try { devicePos = await locate(5000); } catch (err) { /* pas de position */ } }
      const onSite = !!(devicePos && dist(devicePos, point) <= 300);
      const blob = await editor.toBlob();
      const id = await store.createReport({
        taken_at: takenAt, lat: point.lat, lng: point.lng, city: $("r-city").value,
        category: rCat, description: $("r-desc").value.trim(), on_site: onSite
      }, blob);
      toast(t("sent"));
      const p = { ...point };
      resetForm();
      await load();
      fStatus = "open";
      $("f-status").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x.dataset.v === "open"));
      go("s-" + id);
      setTimeout(() => map.setView([p.lat, p.lng], 16), 80);
    } catch (err) {
      console.error(err); toast(errMsg(err));
    } finally {
      sending = false; btn.disabled = false; btn.textContent = t("send");
    }
  });

  // ---------- fiche d'un signalement ----------
  let current = null;
  function zoomPhoto(src) {
    dialog(`<img src="${esc(src)}" alt="">`, [{ label: t("close"), value: null }]);
  }
  function openSheet(id) {
    const r = reports.find((x) => x.id === id);
    if (!r) { if (loaded) { closeSheet(); go("carte"); } return; }
    current = r;
    const open = r.status === "open";
    const now = new Date().toISOString();
    const parts = [];
    parts.push(`<span class="badge ${open ? "open" : "done"}">${esc(t(open ? "status_open" : "status_done"))}</span>`);
    parts.push(`<h2>${esc(catName(r.category))}</h2><p class="where">${esc(cityName(r.city))}</p>`);
    if (open || !r.resolution) {
      parts.push(`<div class="photos"><figure><img src="${esc(r.photo_url)}" alt="" data-zoom></figure></div>`);
    } else {
      parts.push(`<div class="photos two"><figure><img src="${esc(r.photo_url)}" alt="" data-zoom><figcaption>${esc(t("before"))}</figcaption></figure><figure><img src="${esc(r.resolution.photo_url)}" alt="" data-zoom><figcaption>${esc(t("after"))}</figcaption></figure></div>`);
    }
    if (r.description) parts.push(`<p class="desc">${esc(r.description)}</p>`);
    const facts = [
      [t("photo_taken"), fmtDate(r.taken_at)],
      [t("reported_on"), fmtDate(r.created_at)]
    ];
    if (open) facts.push(["", t("days_open", { n: days(r.taken_at, now) })]);
    else facts.push([t("resolved_on"), fmtDate(r.resolved_at)], ["", t("days_to_fix", { n: days(r.taken_at, r.resolved_at) })]);
    facts.push(["", t("confirmations", { n: r.confirmations || 0 })]);
    if (r.on_site) facts.push(["", "✓ " + t("on_site")]);
    parts.push(`<dl class="facts">${facts.map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(b)}</dd></div>`).join("")}</dl>`);
    const confirmed = store.hasDone("c:" + r.id);
    if (open) {
      parts.push(`<div class="actions">
        <button type="button" class="btn green" data-act="fix"><svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg>${esc(t("mark_done"))}</button>
        <button type="button" class="btn" data-act="confirm" ${confirmed ? "disabled" : ""}>${esc(t(confirmed ? "confirmed" : "confirm"))}</button>
      </div>
      <div class="resolve" id="fixbox" hidden></div>`);
    } else {
      parts.push(`<div class="actions">
        <button type="button" class="btn" data-act="notfixed">${esc(t("not_fixed"))}</button>
        <button type="button" class="btn" data-act="again">${esc(t("report_again"))}</button>
      </div>`);
    }
    parts.push(`<div class="links">
      <a href="https://www.google.com/maps/dir/?api=1&destination=${r.lat.toFixed(6)},${r.lng.toFixed(6)}" target="_blank" rel="noopener">${esc(t("directions"))}</a>
      <button type="button" data-act="share">${esc(t("share"))}</button>
      <button type="button" data-act="flag">${esc(t("flag"))}</button>
    </div>`);
    $("sheet-body").innerHTML = parts.join("");
    $("sheet").hidden = false;
    $("sheet").scrollTop = 0;
  }
  function closeSheet() { $("sheet").hidden = true; current = null; }
  $("sheet-x").addEventListener("click", () => { closeSheet(); go("carte"); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { if (!$("dlg").hidden) return; if (!$("sheet").hidden) { closeSheet(); go("carte"); } }
  });

  $("sheet-body").addEventListener("click", async (e) => {
    const img = e.target.closest("img[data-zoom]");
    if (img) { zoomPhoto(img.src); return; }
    const b = e.target.closest("[data-act]");
    if (!b || !current) return;
    const r = current;
    const act = b.dataset.act;
    if (act === "confirm") {
      try { await store.confirm(r.id); r.confirmations = (r.confirmations || 0) + 1; openSheet(r.id); }
      catch (err) { toast(err instanceof store.DupError ? t("already") : errMsg(err)); }
    } else if (act === "share") {
      const url = location.href.split("#")[0] + "#s-" + r.id;
      try { await navigator.clipboard.writeText(url); toast(t("copied")); }
      catch (err) { dialog(`<p style="overflow-wrap:anywhere">${esc(url)}</p>`, [{ label: t("close"), value: null }]); }
    } else if (act === "flag") {
      const reason = await dialog(`<h3>${esc(t("flag_title"))}</h3>`, [
        ...["inapproprie", "prive", "doublon", "faux"].map((k) => ({ label: t("flag_" + k), value: k })),
        { label: t("cancel"), value: null, cls: "ghost" }
      ]);
      if (!reason) return;
      try { await store.flag(r.id, reason); toast(t("flag_done")); await load(); if (current) openSheet(r.id); }
      catch (err) { toast(err instanceof store.DupError ? t("already") : errMsg(err)); }
    } else if (act === "notfixed") {
      try { await store.flag(r.id, "pas_regle", r.resolved_at); toast(t("not_fixed_done")); await load(); if (current) openSheet(r.id); }
      catch (err) { toast(err instanceof store.DupError ? t("already") : errMsg(err)); }
    } else if (act === "again") {
      const p = { lat: r.lat, lng: r.lng }, cat = r.category, city = r.city;
      closeSheet(); go("signaler");
      setTimeout(() => { ensureMiniMap(); setPoint(p); rCat = cat; renderCats(); $("r-city").value = city; rCityTouched = true; }, 80);
    } else if (act === "fix") {
      showFix(r);
    }
  });

  // Marquer réglé : nouvelle photo obligatoire
  function showFix(r) {
    const box = $("fixbox");
    if (!box) return;
    if (!box.hidden) { box.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
    box.hidden = false;
    box.innerHTML = `
      <h3>${esc(t("mark_done_title"))}</h3>
      <p class="hint">${esc(t("mark_done_hint"))}</p>
      <div class="pick" id="fx-pick">
        <label class="btn primary"><input type="file" accept="image/*" capture="environment" id="fx-cam" hidden>${esc(t("take_photo"))}</label>
        <label class="btn"><input type="file" accept="image/*" id="fx-file" hidden>${esc(t("pick_photo"))}</label>
      </div>
      <div id="fx-ed" hidden>
        <div class="canvaswrap" id="fx-canvas"></div>
        <p class="hint">${esc(t("photo_hint"))}</p>
        <p class="meta" id="fx-date"></p>
        <button type="button" class="btn green wide" id="fx-send">${esc(t("mark_done_send"))}</button>
      </div>`;
    box.scrollIntoView({ behavior: "smooth", block: "start" });
    let fed = null, fdate = null;
    const onFile = async (file) => {
      if (!file) return;
      try { fed = await MP.photo.open(file); } catch (err) { toast(t("err_photo")); return; }
      const fromPhoto = !!fed.meta.takenAt && new Date(fed.meta.takenAt) >= new Date(r.taken_at);
      fdate = (fromPhoto ? fed.meta.takenAt : new Date()).toISOString();
      $("fx-canvas").innerHTML = ""; $("fx-canvas").appendChild(fed.canvas);
      $("fx-pick").hidden = true; $("fx-ed").hidden = false;
      $("fx-date").innerHTML = `${esc(t("photo_date"))} <b>${esc(fmtDate(fdate))}</b> <small>(${esc(t(fromPhoto ? "date_from_photo" : "date_now"))})</small>`;
    };
    $("fx-cam").addEventListener("change", (e) => onFile(e.target.files[0]));
    $("fx-file").addEventListener("change", (e) => onFile(e.target.files[0]));
    box.addEventListener("click", async (e) => {
      if (!e.target.closest("#fx-send") || !fed) return;
      const btn = $("fx-send"); btn.disabled = true; btn.textContent = t("sending");
      try {
        let onSite = false;
        if (fed.meta.gps) onSite = dist(fed.meta.gps, r) <= 300;
        if (!onSite) { try { const p = await locate(6000); onSite = dist(p, r) <= 300; } catch (err) { /* pas de position */ } }
        const blob = await fed.toBlob();
        await store.resolve(r.id, { taken_at: fdate, on_site: onSite }, blob);
        toast(t("done_sent"));
        await load();
        openSheet(r.id);
      } catch (err) {
        console.error(err); toast(errMsg(err));
        btn.disabled = false; btn.textContent = t("mark_done_send");
      }
    });
  }

  // ---------- navigation ----------
  const VIEWS = ["carte", "signaler", "classement", "apropos"];
  function go(name) {
    if (location.hash !== "#" + name) location.hash = name; else route();
  }
  function route() {
    const h = location.hash.replace(/^#/, "") || "carte";
    const isSheet = h.startsWith("s-");
    const view = isSheet ? "carte" : (VIEWS.includes(h) ? h : "carte");
    for (const v of VIEWS) $("v-" + v).hidden = v !== view;
    document.querySelectorAll(".tabs a").forEach((a) => a.classList.toggle("on", a.dataset.go === view));
    if (view === "carte") setTimeout(() => map.invalidateSize(), 30);
    if (view === "signaler") ensureMiniMap();
    if (isSheet) {
      const id = h.slice(2);
      const r = reports.find((x) => x.id === id);
      openSheet(id);
      if (r && !map.getBounds().contains([r.lat, r.lng])) map.setView([r.lat, r.lng], Math.max(map.getZoom(), 14));
    } else closeSheet();
    if (view !== "carte") window.scrollTo(0, 0);
  }
  window.addEventListener("hashchange", route);

  // ---------- démarrage ----------
  if (!store.shared) { $("demo").hidden = false; document.body.classList.add("hasdemo"); }
  applyLang();
  route();
  load().then(() => { if (location.hash.startsWith("#s-")) route(); });
}
