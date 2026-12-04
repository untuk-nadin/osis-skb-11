// Vercel serverless function. Database: Upstash Redis (REST), no npm packages needed.
const U = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const T = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

async function R(...c) {
  const r = await fetch(U, { method: "POST", headers: { Authorization: "Bearer " + T }, body: JSON.stringify(c) });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
const get = async (k, d) => { const v = await R("GET", k); return v ? JSON.parse(v) : d; };
const set = (k, v) => R("SET", k, JSON.stringify(v));
const S = (v, n) => String(v || "").slice(0, n);
const mOf = x => Array.isArray(x.msgs) ? x.msgs : [{ f: "c", x: x.isi || "", t: x.t }].concat(x.balasan ? [{ f: "a", x: x.balasan, t: x.tb || x.t }] : []);
async function vapid() {
  const webpush = require("web-push");
  let k = await get("osis:vapid", null);
  if (!k) { k = webpush.generateVAPIDKeys(); await set("osis:vapid", k); }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "https://osis-skb-11.vercel.app", k.publicKey, k.privateKey);
  return { webpush, key: k.publicKey };
}
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (!U || !T) return res.status(500).json({ error: "Database belum terhubung" });
    const q = req.query || {};
    const b = req.body && typeof req.body === "object" ? req.body : {};
    const a = q.a || b.a;
    const admin = !!process.env.ADMIN_PASSWORD && req.headers["x-admin"] === process.env.ADMIN_PASSWORD;

    if (req.method === "GET") {
      if (a === "site") return res.json({ site: await get("osis:site", null), photos: await get("osis:photos", []) });
      if (a === "vapid") { try { return res.json({ key: (await vapid()).key }); } catch (e) { return res.status(500).json({ error: "Push belum aktif: " + e.message }); } }
      if (a === "photo") {
        const d = await R("GET", "osis:ph:" + S(q.id, 40));
        const m = d && /^data:(image\/[\w+.-]+);base64,(.+)$/.exec(d);
        if (!m) return res.status(404).end();
        res.setHeader("Content-Type", m[1]);
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        return res.end(Buffer.from(m[2], "base64"));
      }
      return res.status(400).json({ error: "Permintaan tidak valid" });
    }

    // Public: kirim aduan (hanya bisa dibaca admin)
    if (a === "aduan") {
      const isi = S(b.isi, 2000).trim();
      if (!isi) return res.status(400).json({ error: "Isi aduan kosong" });
      const l = await get("osis:aduan", []);
      const al = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      let kode = "";
      for (let i = 0; i < 6; i++) kode += al[Math.floor(Math.random() * al.length)];
      l.unshift({ id: uid(), kode, t: Date.now(), nama: S(b.nama, 80) || "Anonim", kat: S(b.kat, 60), isi, msgs: [{ f: "c", x: isi, t: Date.now() }] });
      await set("osis:aduan", l.slice(0, 500));
      return res.json({ ok: 1, kode });
    }

    // Public: cek balasan memakai kode aduan
    if (a === "cek") {
      const k = S(b.kode, 12).trim().toUpperCase();
      const x = k && (await get("osis:aduan", [])).find(y => y.kode === k);
      if (!x) return res.status(404).json({ error: "Kode aduan tidak ditemukan" });
      if (x.done) return res.json({ done: 1, kat: x.kat });
      return res.json({ kat: x.kat, msgs: mOf(x) });
    }

    // Public: simpan langganan notifikasi push untuk satu aduan
    if (a === "sub") {
      const k = S(b.kode, 12).trim().toUpperCase();
      const sb = b.sub || {};
      const ep = S(sb.endpoint, 600);
      if (!/^https:\/\//.test(ep) || !sb.keys || typeof sb.keys.p256dh !== "string" || typeof sb.keys.auth !== "string") return res.status(400).json({ error: "Langganan tidak valid" });
      const l = await get("osis:aduan", []);
      const x = k && l.find(y => y.kode === k);
      if (!x || x.done) return res.status(404).json({ error: "Kode aduan tidak ditemukan" });
      x.subs = (x.subs || []).filter(z => z.endpoint !== ep).concat([{ endpoint: ep, keys: { p256dh: S(sb.keys.p256dh, 200), auth: S(sb.keys.auth, 100) } }]).slice(-3);
      await set("osis:aduan", l);
      return res.json({ ok: 1 });
    }

    // Public: kirim pesan lanjutan di chat aduan
    if (a === "chat") {
      const k = S(b.kode, 12).trim().toUpperCase();
      const isi = S(b.isi, 1000).trim();
      if (!isi) return res.status(400).json({ error: "Pesan kosong" });
      const l = await get("osis:aduan", []);
      const x = k && l.find(y => y.kode === k);
      if (!x) return res.status(404).json({ error: "Kode aduan tidak ditemukan" });
      if (x.done) return res.status(410).json({ error: "Aduan sudah selesai" });
      const ms = mOf(x).slice();
      if (ms.length >= 200) return res.status(400).json({ error: "Percakapan terlalu panjang" });
      const last = ms[ms.length - 1];
      if (last && last.f === "c" && Date.now() - last.t < 1500) return res.status(429).json({ error: "Terlalu cepat, tunggu sebentar" });
      ms.push({ f: "c", x: isi, t: Date.now() });
      x.msgs = ms;
      await set("osis:aduan", l);
      return res.json({ ok: 1, msgs: ms });
    }

    // Admin only
    if (!admin) return res.status(401).json({ error: "Password salah" });
    if (a === "login") return res.json({ ok: 1 });

    if (a === "save") {
      const s = b.site || {};
      const acts = (Array.isArray(s.acts) ? s.acts : []).slice(0, 60).map(x => ({ tgl: S(x.tgl, 40), judul: S(x.judul, 120), isi: S(x.isi, 500) }));
      const logo = typeof s.logo === "string" && /^data:image\//.test(s.logo) && s.logo.length < 400000 ? s.logo : "";
      const members = Array.isArray(s.members) ? s.members.slice(0, 80).map(x => ({ nama: S(x.nama, 80), jabatan: S(x.jabatan, 60), baris: Math.min(5, Math.max(1, parseInt(x.baris) || 4)), foto: typeof x.foto === "string" && /^data:image\//.test(x.foto) && x.foto.length < 60000 ? x.foto : "" })) : undefined;
      const tiles = Array.isArray(s.tiles) ? s.tiles.slice(0, 24).map(t => S(t, 40)) : undefined;
      const visi = S(s.visi, 800);
      const misi = Array.isArray(s.misi) ? s.misi.slice(0, 20).map(t => S(t, 300)).filter(Boolean) : undefined;
      const stats = Array.isArray(s.stats) ? s.stats.slice(0, 6).map(x => ({ n: S(x && x.n, 12), l: S(x && x.l, 40) })) : undefined;
      let tx;
      if (s.tx && typeof s.tx === "object") {
        tx = {};
        Object.keys(s.tx).slice(0, 60).forEach(k => { const v = S(s.tx[k], 400); const kk = S(k, 30).replace(/[^a-z0-9_]/gi, ""); if (v && kk) tx[kk] = v; });
      }
      const hex = v => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v)) ? v : "";
      const sp = s.snd && typeof s.snd === "object" ? s.snd : {};
      const snd = {
        p: ["off", "ding", "chime", "pop", "bell", "melodi", "alarm", "custom"].includes(sp.p) ? sp.p : "chime",
        v: Math.min(1, Math.max(0, Number(sp.v) || 0.7)),
        f: typeof sp.f === "string" && /^data:audio\//.test(sp.f) && sp.f.length < 350000 ? sp.f : ""
      };
      let captions;
      if (s.captions && typeof s.captions === "object") {
        captions = {};
        Object.keys(s.captions).slice(0, 120).forEach(k => { const v = S(s.captions[k], 80); if (v) captions[S(k, 40)] = v; });
      }
      await set("osis:site", { title: S(s.title, 80), tagline: S(s.tagline, 200), ig: S(s.ig, 40).replace("@", ""), logo, acts, members, tiles, captions, visi, misi, stats, tx, snd, c1: hex(s.c1), c2: hex(s.c2) });
      return res.json({ ok: 1 });
    }
    if (a === "addphoto") {
      const img = String(b.img || "");
      if (!/^data:image\/(jpeg|png|webp);base64,/.test(img) || img.length > 700000) return res.status(400).json({ error: "Foto tidak valid atau terlalu besar" });
      const id = uid();
      await R("SET", "osis:ph:" + id, img);
      const p = await get("osis:photos", []);
      p.unshift(id);
      await set("osis:photos", p.slice(0, 80));
      return res.json({ ok: 1, id });
    }
    if (a === "delphoto") {
      const id = S(b.id, 40);
      await set("osis:photos", (await get("osis:photos", [])).filter(x => x !== id));
      await R("DEL", "osis:ph:" + id);
      return res.json({ ok: 1 });
    }
    if (a === "reply") {
      const l = await get("osis:aduan", []);
      const x = l.find(y => y.id === S(b.id, 40));
      if (!x) return res.status(404).json({ error: "Aduan tidak ditemukan" });
      const v = S(b.balasan, 2000).trim();
      if (!v) return res.status(400).json({ error: "Balasan kosong" });
      if (x.done) return res.status(400).json({ error: "Aduan sudah selesai, buka lagi dulu" });
      const ms = mOf(x).slice();
      ms.push({ f: "a", x: v, t: Date.now() });
      x.msgs = ms; x.balasan = v; x.tb = Date.now();
      await set("osis:aduan", l);
      let pushed = 0;
      if (x.subs && x.subs.length) {
        try {
          const { webpush } = await vapid();
          const site = (await get("osis:site", null)) || {};
          const tx = site.tx || {};
          const payload = JSON.stringify({ title: tx.notif_t || "Ada balasan dari admin OSIS", body: tx.notif_b || "Buka halaman Aduan untuk membaca balasanmu.", url: "/#aduan", tag: "osis-" + x.kode });
          const dead = [];
          await Promise.all(x.subs.map(sub => webpush.sendNotification(sub, payload, { TTL: 86400 }).then(() => { pushed++; }).catch(e => { if (e && (e.statusCode === 404 || e.statusCode === 410)) dead.push(sub.endpoint); })));
          if (dead.length) { x.subs = x.subs.filter(z => !dead.includes(z.endpoint)); await set("osis:aduan", l); }
        } catch (e) { /* push gagal tidak membatalkan balasan */ }
      }
      return res.json({ ok: 1, pushed });
    }
    if (a === "done") {
      const l = await get("osis:aduan", []);
      const x = l.find(y => y.id === S(b.id, 40));
      if (!x) return res.status(404).json({ error: "Aduan tidak ditemukan" });
      x.done = !!b.done; x.td = Date.now(); if (x.done) delete x.subs;
      await set("osis:aduan", l);
      return res.json({ ok: 1 });
    }
    if (a === "aduanlist") return res.json({ list: await get("osis:aduan", []) });
    if (a === "deladuan") {
      const id = S(b.id, 40);
      await set("osis:aduan", (await get("osis:aduan", [])).filter(x => x.id !== id));
      return res.json({ ok: 1 });
    }
    return res.status(400).json({ error: "Aksi tidak dikenal" });
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e) });
  }
};
