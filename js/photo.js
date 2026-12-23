// Lecture, réduction, floutage et export des photos.
// Toute photo est redessinée dans un canvas puis réencodée en JPEG :
// les métadonnées cachées (EXIF, modèle du téléphone, GPS…) disparaissent.
window.MP = window.MP || {};
MP.photo = (() => {
  const MAX_SIDE = 1600;
  const MAX_BYTES = 900 * 1024;

  async function readMeta(file) {
    const out = { takenAt: null, gps: null };
    if (!window.exifr) return out;
    try {
      const m = await window.exifr.parse(file, { tiff: true, exif: true, gps: true });
      if (m) {
        const d = m.DateTimeOriginal || m.CreateDate || m.DateTime;
        if (d instanceof Date && !isNaN(d) && d.getFullYear() > 2000 && d <= new Date(Date.now() + 864e5)) out.takenAt = d;
        if (typeof m.latitude === "number" && typeof m.longitude === "number" && isFinite(m.latitude) && isFinite(m.longitude)) {
          out.gps = { lat: m.latitude, lng: m.longitude };
        }
      }
    } catch (e) { /* photo sans EXIF */ }
    return out;
  }

  async function decode(file) {
    if (window.createImageBitmap) {
      try { return await createImageBitmap(file, { imageOrientation: "from-image" }); } catch (e) { /* repli */ }
    }
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.decoding = "async";
      await new Promise((ok, ko) => { img.onload = ok; img.onerror = ko; img.src = url; });
      return img;
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }

  // Ouvre un fichier et prépare un éditeur (canvas) avec floutage par toucher.
  async function open(file) {
    const meta = await readMeta(file);
    const src = await decode(file);
    const w0 = src.width || src.naturalWidth, h0 = src.height || src.naturalHeight;
    if (!w0 || !h0) throw new Error("decode");
    const k = Math.min(1, MAX_SIDE / Math.max(w0, h0));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w0 * k);
    canvas.height = Math.round(h0 * k);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    if (src.close) src.close();
    const history = [];

    function pixelate(px, py) {
      const W = canvas.width, H = canvas.height;
      const r = Math.round(Math.max(W, H) * 0.07);
      const block = Math.max(8, Math.round(Math.max(W, H) / 70));
      const x0 = Math.max(0, Math.round(px - r)), y0 = Math.max(0, Math.round(py - r));
      const x1 = Math.min(W, Math.round(px + r)), y1 = Math.min(H, Math.round(py + r));
      if (x1 <= x0 || y1 <= y0) return;
      history.push(ctx.getImageData(0, 0, W, H));
      if (history.length > 12) history.shift();
      const data = ctx.getImageData(x0, y0, x1 - x0, y1 - y0);
      const d = data.data, bw = x1 - x0, bh = y1 - y0;
      for (let by = 0; by < bh; by += block) {
        for (let bx = 0; bx < bw; bx += block) {
          let rr = 0, gg = 0, b = 0, n = 0;
          for (let y = by; y < Math.min(by + block, bh); y++) for (let x = bx; x < Math.min(bx + block, bw); x++) {
            const i = (y * bw + x) * 4; rr += d[i]; gg += d[i + 1]; b += d[i + 2]; n++;
          }
          rr /= n; gg /= n; b /= n;
          for (let y = by; y < Math.min(by + block, bh); y++) for (let x = bx; x < Math.min(bx + block, bw); x++) {
            const i = (y * bw + x) * 4; d[i] = rr; d[i + 1] = gg; d[i + 2] = b;
          }
        }
      }
      ctx.putImageData(data, x0, y0);
    }

    // Touche sur l'image affichée : coordonnées converties vers le canvas.
    canvas.addEventListener("click", (e) => {
      const rect = canvas.getBoundingClientRect();
      pixelate((e.clientX - rect.left) * canvas.width / rect.width, (e.clientY - rect.top) * canvas.height / rect.height);
      canvas.dispatchEvent(new CustomEvent("blurchange"));
    });

    function undo() {
      const last = history.pop();
      if (last) ctx.putImageData(last, 0, 0);
      canvas.dispatchEvent(new CustomEvent("blurchange"));
    }

    async function toBlob(maxSide = MAX_SIDE, maxBytes = MAX_BYTES) {
      let c = canvas;
      if (Math.max(c.width, c.height) > maxSide) {
        const s = maxSide / Math.max(c.width, c.height);
        c = document.createElement("canvas");
        c.width = Math.round(canvas.width * s); c.height = Math.round(canvas.height * s);
        c.getContext("2d").drawImage(canvas, 0, 0, c.width, c.height);
      }
      let q = 0.82, blob = null;
      for (let i = 0; i < 6; i++) {
        blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", q));
        if (blob && blob.size <= maxBytes) return blob;
        q -= 0.1;
      }
      if (blob && blob.size <= maxBytes * 1.6) return blob;
      return toBlob(Math.round(maxSide * 0.75), maxBytes);
    }

    return {
      canvas, meta, undo, toBlob,
      canUndo: () => history.length > 0
    };
  }

  function blobToDataURL(blob) {
    return new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ko; r.readAsDataURL(blob); });
  }

  // Photos d'exemple dessinées pour le mode démo.
  const cache = {};
  function sample(cat, seed, fixed) {
    const key = cat + ":" + seed + ":" + (fixed ? 1 : 0);
    if (cache[key]) return cache[key];
    const c = document.createElement("canvas");
    c.width = 640; c.height = 480;
    const g = c.getContext("2d");
    let s = seed * 9301 + 49297;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    const sky = g.createLinearGradient(0, 0, 0, 260);
    sky.addColorStop(0, "#8ec5e8"); sky.addColorStop(1, "#d9ecf5");
    g.fillStyle = sky; g.fillRect(0, 0, 640, 260);
    // façades
    for (let x = -20; x < 640; x += 90 + rnd() * 40) {
      const h = 110 + rnd() * 120;
      g.fillStyle = ["#e9dcc4", "#f2e8d8", "#e3cfb0", "#f5f0e6"][Math.floor(rnd() * 4)];
      g.fillRect(x, 260 - h, 100, h);
      g.fillStyle = "rgba(60,80,100,.35)";
      for (let wy = 260 - h + 18; wy < 240; wy += 34) for (let wx = x + 14; wx < x + 90; wx += 28) g.fillRect(wx, wy, 14, 18);
    }
    g.fillStyle = "#b9b2a6"; g.fillRect(0, 260, 640, 40);
    g.fillStyle = "#6f6f6f"; g.fillRect(0, 300, 640, 180);
    g.fillStyle = "#d8d3c8"; g.fillRect(0, 296, 640, 6);
    if (!fixed) {
      if (cat === "dechets") {
        for (let i = 0; i < 14; i++) {
          const x = 180 + rnd() * 280, y = 300 + rnd() * 60, r = 18 + rnd() * 26;
          g.fillStyle = ["#1d1d1d", "#2f4f2f", "#5a5a5a", "#ece6d8", "#3355aa"][Math.floor(rnd() * 5)];
          g.beginPath(); g.ellipse(x, y, r, r * 0.8, 0, 0, 7); g.fill();
        }
      } else if (cat === "voirie") {
        g.fillStyle = "#3b3b3b"; g.beginPath(); g.ellipse(320, 390, 120, 40, 0, 0, 7); g.fill();
        g.fillStyle = "#4f6a78"; g.beginPath(); g.ellipse(320, 395, 90, 26, 0, 0, 7); g.fill();
      } else if (cat === "eclairage") {
        g.strokeStyle = "#333"; g.lineWidth = 10; g.beginPath(); g.moveTo(320, 300); g.lineTo(320, 90); g.lineTo(380, 120); g.stroke();
        g.fillStyle = "#555"; g.fillRect(370, 118, 30, 14);
        g.strokeStyle = "#222"; g.lineWidth = 3; g.beginPath(); g.moveTo(378, 132); g.lineTo(392, 160); g.lineTo(384, 172); g.stroke();
      } else if (cat === "eau") {
        g.fillStyle = "rgba(70,110,130,.85)"; g.beginPath(); g.ellipse(320, 400, 200, 50, 0, 0, 7); g.fill();
        g.fillStyle = "#222"; g.fillRect(300, 360, 40, 12);
      } else if (cat === "espaces_verts") {
        g.fillStyle = "#a08a5a"; g.fillRect(120, 300, 400, 120);
        g.strokeStyle = "#5b4630"; g.lineWidth = 9; g.beginPath(); g.moveTo(320, 380); g.lineTo(320, 220); g.moveTo(320, 260); g.lineTo(280, 220); g.moveTo(320, 250); g.lineTo(360, 200); g.stroke();
      } else {
        g.fillStyle = "#6b4b2b"; g.save(); g.translate(320, 360); g.rotate(-0.25); g.fillRect(-110, -14, 220, 18); g.restore();
        g.fillStyle = "#333"; g.fillRect(230, 360, 10, 50); g.fillRect(400, 340, 10, 50);
      }
    } else {
      if (cat === "eclairage") {
        g.strokeStyle = "#333"; g.lineWidth = 10; g.beginPath(); g.moveTo(320, 300); g.lineTo(320, 90); g.lineTo(380, 120); g.stroke();
        g.fillStyle = "#ffd84a"; g.beginPath(); g.arc(386, 128, 18, 0, 7); g.fill();
      } else if (cat === "espaces_verts") {
        g.fillStyle = "#5c9a3c"; g.fillRect(120, 300, 400, 120);
        g.fillStyle = "#3f7d2b"; g.beginPath(); g.arc(320, 220, 60, 0, 7); g.fill();
        g.fillStyle = "#5b4630"; g.fillRect(314, 260, 12, 120);
      } else if (cat === "mobilier") {
        g.fillStyle = "#2c6e49"; g.fillRect(210, 340, 220, 18); g.fillStyle = "#333"; g.fillRect(230, 358, 10, 50); g.fillRect(400, 358, 10, 50);
      }
    }
    g.fillStyle = "rgba(0,0,0,.55)"; g.fillRect(0, 444, 640, 36);
    g.fillStyle = "#fff"; g.font = "600 18px Rubik, sans-serif"; g.fillText("Photo d'exemple · صورة مثال", 16, 468);
    return (cache[key] = c.toDataURL("image/jpeg", 0.7));
  }

  return { open, blobToDataURL, sample };
})();
