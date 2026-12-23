// Stockage des signalements.
// - Mode partagé : Supabase (base Postgres + stockage des photos), si config.js est rempli.
// - Mode démo : stockage local du navigateur, avec des exemples.
window.MP = window.MP || {};
MP.store = (() => {
  const C = MP.CONFIG || {};
  const shared = !!(C.SUPABASE_URL && C.SUPABASE_KEY && window.supabase);
  const LS = (() => { try { const k = "__mp"; localStorage.setItem(k, 1); localStorage.removeItem(k); return localStorage; } catch (e) { return null; } })();
  const mem = {};
  const get = (k, d) => { try { const v = LS ? LS.getItem(k) : mem[k]; return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
  const set = (k, v) => { const s = JSON.stringify(v); if (LS) LS.setItem(k, s); else mem[k] = s; };

  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() :
    "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & 15) >> (c / 4)).toString(16)));

  // Identifiant anonyme de l'appareil (sert seulement à limiter les abus).
  let device = get("mp_device", null);
  if (!device) { device = uuid(); try { set("mp_device", device); } catch (e) { /* ignore */ } }

  // Ce que cet appareil a déjà fait (pour ne pas confirmer ou alerter deux fois).
  const done = get("mp_done", {});
  const markDone = (key) => { done[key] = 1; try { set("mp_done", done); } catch (e) { /* ignore */ } };
  const hasDone = (key) => !!done[key];

  class RateError extends Error {}
  class DupError extends Error {}

  // ---------- Mode partagé (Supabase) ----------
  let sb = null;
  if (shared) sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const bucket = C.BUCKET || "photos";
  const publicUrl = (path) => `${C.SUPABASE_URL.replace(/\/$/, "")}/storage/v1/object/public/${bucket}/${path}`;
  const REPORT_COLS = "id,created_at,taken_at,lat,lng,city,category,description,photo_path,on_site,status,resolved_at,confirmations";

  function check(error) {
    if (!error) return;
    const msg = (error.message || "") + " " + (error.details || "") + " " + (error.code || "");
    if (/rate_limit/i.test(msg)) throw new RateError(msg);
    if (/duplicate|23505/i.test(msg)) throw new DupError(msg);
    throw new Error(msg);
  }

  async function pageAll(table, cols, filter) {
    const out = [];
    for (let from = 0; from < 50000; from += 1000) {
      let q = sb.from(table).select(cols).range(from, from + 999);
      if (filter) q = filter(q);
      const { data, error } = await q;
      check(error);
      out.push(...data);
      if (data.length < 1000) break;
    }
    return out;
  }

  async function sbList() {
    const [reports, fixes] = await Promise.all([
      pageAll("reports", REPORT_COLS, (q) => q.order("created_at", { ascending: true })),
      pageAll("resolutions", "report_id,created_at,taken_at,photo_path,on_site", (q) => q.order("created_at", { ascending: true }))
    ]);
    const last = {};
    for (const f of fixes) last[f.report_id] = f;
    return reports.map((r) => {
      const f = r.status === "resolved" ? last[r.id] : null;
      return {
        ...r,
        photo_url: publicUrl(r.photo_path),
        resolution: f ? { taken_at: f.taken_at, created_at: f.created_at, on_site: f.on_site, photo_url: publicUrl(f.photo_path) } : null
      };
    });
  }

  async function upload(path, blob) {
    const { error } = await sb.storage.from(bucket).upload(path, blob, { contentType: "image/jpeg", upsert: false, cacheControl: "31536000" });
    check(error);
  }

  // ---------- Mode démo (local) ----------
  const DEMO_KEY = "mp_demo_v1";
  function demoSeed() {
    const rows = [];
    let s = 7;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    const weights = [["casablanca", 14], ["rabat", 7], ["sale", 5], ["marrakech", 8], ["fes", 6], ["tanger", 6], ["agadir", 5], ["meknes", 4], ["oujda", 3], ["kenitra", 3], ["tetouan", 3], ["eljadida", 2], ["laayoune", 2], ["dakhla", 1], ["nador", 2], ["safi", 2], ["beni-mellal", 2]];
    const byId = Object.fromEntries(MP.CITIES.map((c) => [c[0], c]));
    const now = Date.now();
    let n = 0;
    for (const [id, count] of weights) {
      const c = byId[id];
      for (let i = 0; i < count; i++) {
        const cat = MP.CATEGORIES[Math.floor(rnd() * MP.CATEGORIES.length)];
        const ageDays = 2 + Math.floor(rnd() * 60);
        const created = new Date(now - ageDays * 864e5 - rnd() * 864e5);
        const resolved = rnd() < (id === "rabat" || id === "agadir" ? 0.6 : 0.33);
        const fixDays = 1 + Math.floor(rnd() * Math.min(ageDays - 1, 20));
        n++;
        const row = {
          id: "demo-" + n, sample: n,
          created_at: created.toISOString(), taken_at: created.toISOString(),
          lat: c[3] + (rnd() - 0.5) * 0.06, lng: c[4] + (rnd() - 0.5) * 0.07,
          city: id, category: cat,
          description: "", on_site: rnd() < 0.8,
          status: resolved ? "resolved" : "open",
          resolved_at: resolved ? new Date(created.getTime() + fixDays * 864e5).toISOString() : null,
          confirmations: Math.floor(rnd() * 6), flags: {}, hidden: false
        };
        if (resolved) row.resolution = { taken_at: row.resolved_at, created_at: row.resolved_at, on_site: true, sample: true };
        rows.push(row);
      }
    }
    return rows;
  }
  function demoRows() {
    let rows = get(DEMO_KEY, null);
    if (!rows) { rows = demoSeed(); demoSave(rows); }
    return rows;
  }
  function demoSave(rows) {
    try { set(DEMO_KEY, rows); } catch (e) { throw new Error("storage"); }
  }
  function demoView(r) {
    const out = { ...r };
    out.photo_url = r.sample ? MP.photo.sample(r.category, r.sample, false) : r.photo;
    if (r.resolution) out.resolution = { ...r.resolution, photo_url: r.resolution.sample ? MP.photo.sample(r.category, r.sample, true) : r.resolution.photo };
    delete out.photo; delete out.flags;
    return out;
  }
  // Limite d'envois par appareil, comme en mode partagé.
  function demoRate(kind, max) {
    const key = "mp_rate_" + kind, now = Date.now();
    const list = get(key, []).filter((t) => now - t < 3600e3);
    if (list.length >= max) throw new RateError("rate_limit");
    list.push(now); set(key, list);
  }

  // ---------- API commune ----------
  return {
    shared, device, uuid, hasDone, RateError, DupError,

    async list() {
      if (shared) return sbList();
      return demoRows().filter((r) => !r.hidden).map(demoView);
    },

    async createReport(row, blob) {
      const id = row.id || uuid();
      const rec = {
        id, taken_at: row.taken_at, lat: +row.lat.toFixed(6), lng: +row.lng.toFixed(6),
        city: row.city, category: row.category, description: (row.description || "").slice(0, 280) || null,
        on_site: !!row.on_site, device
      };
      if (shared) {
        rec.photo_path = `r/${id}.jpg`;
        await upload(rec.photo_path, blob);
        const { error } = await sb.from("reports").insert(rec);
        check(error);
        return id;
      }
      demoRate("report", 10);
      const small = await MP.photo.blobToDataURL(blob);
      const rows = demoRows();
      rows.push({ ...rec, created_at: new Date().toISOString(), photo: small, status: "open", resolved_at: null, confirmations: 0, flags: {}, hidden: false });
      demoSave(rows);
      return id;
    },

    async resolve(reportId, info, blob) {
      const id = uuid();
      if (shared) {
        const path = `f/${id}.jpg`;
        await upload(path, blob);
        const { error } = await sb.from("resolutions").insert({ id, report_id: reportId, taken_at: info.taken_at, photo_path: path, on_site: !!info.on_site, device });
        check(error);
        return;
      }
      demoRate("resolution", 20);
      const rows = demoRows();
      const r = rows.find((x) => x.id === reportId);
      if (!r || r.status !== "open") throw new Error("not_open");
      const photo = await MP.photo.blobToDataURL(blob);
      r.status = "resolved"; r.resolved_at = info.taken_at;
      r.resolution = { taken_at: info.taken_at, created_at: new Date().toISOString(), on_site: !!info.on_site, photo };
      r.flags = Object.fromEntries(Object.entries(r.flags || {}).filter(([k]) => !k.startsWith("pas_regle")));
      demoSave(rows);
    },

    async confirm(reportId) {
      const key = "c:" + reportId;
      if (hasDone(key)) throw new DupError("dup");
      if (shared) {
        const { error } = await sb.from("confirmations").insert({ report_id: reportId, device });
        try { check(error); } catch (e) { if (e instanceof DupError) markDone(key); throw e; }
      } else {
        const rows = demoRows(); const r = rows.find((x) => x.id === reportId);
        if (r) { r.confirmations = (r.confirmations || 0) + 1; demoSave(rows); }
      }
      markDone(key);
    },

    // reason : inapproprie | prive | doublon | faux | pas_regle
    async flag(reportId, reason, resolvedAt) {
      const key = "f:" + reportId + ":" + reason + (reason === "pas_regle" ? ":" + resolvedAt : "");
      if (hasDone(key)) throw new DupError("dup");
      if (shared) {
        const { error } = await sb.from("flags").insert({ report_id: reportId, reason, device });
        try { check(error); } catch (e) { if (e instanceof DupError) markDone(key); throw e; }
      } else {
        const rows = demoRows(); const r = rows.find((x) => x.id === reportId);
        if (r) {
          r.flags = r.flags || {};
          // en mode démo, une alerte compte pour deux pour voir l'effet
          r.flags[reason] = (r.flags[reason] || 0) + 2;
          if (reason === "pas_regle" && r.flags.pas_regle >= 2 && r.status === "resolved") {
            r.status = "open"; r.resolved_at = null; r.resolution = null; r.flags.pas_regle = 0;
          } else if (reason !== "pas_regle") {
            const total = Object.entries(r.flags).filter(([k]) => k !== "pas_regle").reduce((a, [, v]) => a + v, 0);
            if (total >= 3) r.hidden = true;
          }
          demoSave(rows);
        }
      }
      markDone(key);
    },

    resetDemo() { if (!shared) { try { (LS || {}).removeItem && LS.removeItem(DEMO_KEY); } catch (e) { /* ignore */ } delete mem[DEMO_KEY]; } }
  };
})();
