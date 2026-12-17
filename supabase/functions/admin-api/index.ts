// FRA admin-api — CMS CRUD (admin token) + public checkout (Tpay) + public order status.
// Prices are ALWAYS computed here from the database; the browser only sends ids.
import { db, cfg, listOf, sendMail, shell, table, row, chip, esc, zl } from "../_shared/mail.ts";
import { tpayConfigured, tpayCreateTransaction, tpayToken, TPAY_API } from "../_shared/tpay.ts";
import { fulfillOrder, sendOrderMails, VAT_RATE, gross, round2 } from "../_shared/orders.ts";
import { syncToFpl } from "../_shared/fpl.ts";
import { gcalSync, gcalLater, gcalConfigured } from "../_shared/gcal.ts";
import { BW, bwItem, bwOn } from "../_shared/blackweek.ts";
import { REASON, normCode, validCode, stateOf, findCode, fits, offFor, reserve, release, describeTarget, variantsOf, takeOff, type Code } from "../_shared/discounts.ts";
import { GIFT_CARD, CARD_BATCH, CARD_MIN, CARD_MAX, cardAmount, isCard } from "../_shared/giftcard.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-admin-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const SITE = (Deno.env.get("SITE_URL") ?? "https://fastlineracingacademy.pl").replace(/\/$/, "");
const SUPA = Deno.env.get("SUPABASE_URL")!;
const TEST_PAYMENTS = Deno.env.get("FRA_TEST_PAYMENTS") === "1";

/* ---------------- translation (Barabash AI) ---------------- */
let _aiKey: string | null = null;
async function getAiKey() {
  if (_aiKey !== null) return _aiKey;
  const env = Deno.env.get("BARABASH_AI_KEY");
  if (env) { _aiKey = env; return env; }
  _aiKey = await cfg("barabash_ai_key");
  return _aiKey;
}
async function translateBatch(texts: string[], timeoutMs = 20000) {
  const key = await getAiKey();
  const url = Deno.env.get("BARABASH_AI_URL") ?? "https://barabash-ai.tailcd3444.ts.net/v1/chat/completions";
  const model = Deno.env.get("BARABASH_AI_MODEL") ?? "qwen3.5:9b";
  const clean = texts.map((t) => (t ?? "").toString());
  if (!key || clean.every((t) => !t.trim())) return clean.map(() => null);
  try {
    const prompt =
      "Przetlumacz ponizsze krotkie teksty marketingowe (branza motorsport) z polskiego na angielski. " +
      "Zachowaj ton, wielkosc liter naglowkow (jesli CAPS to CAPS), tagi HTML i jednostki. " +
      "Zwroc WYLACZNIE tablice JSON stringow w tej samej kolejnosci, bez zadnych komentarzy.\n\n" + JSON.stringify(clean);
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), timeoutMs);
    const r = await fetch(url, {
      method: "POST", signal: ctl.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, think: false, temperature: 0.2, stream: false, messages: [{ role: "user", content: prompt }] }),
    });
    clearTimeout(to);
    const j = await r.json();
    let txt = j?.choices?.[0]?.message?.content ?? "";
    const m = txt.match(/\[[\s\S]*\]/);
    if (m) txt = m[0];
    const arr = JSON.parse(txt);
    if (Array.isArray(arr)) return clean.map((_, i) => (typeof arr[i] === "string" && arr[i].trim() ? arr[i] : null));
  } catch (_) { /* translation is best-effort */ }
  return clean.map(() => null);
}
async function autoTranslate(row: Record<string, unknown>, plFields: string[]) {
  const en = await translateBatch(plFields.map((f) => String(row[f] ?? "")));
  const out = { ...row };
  plFields.forEach((f, i) => { if (en[i]) out[f.replace(/_pl$/, "_en")] = en[i]; });
  return out;
}
const PL_FIELDS: Record<string, string[]> = {
  cars: ["description_pl", "intro_pl"],
  instructors: ["label_pl", "subtitle_pl", "description_pl"],
  events: ["title_pl", "stage_pl", "location_pl", "weekday_pl", "month_pl", "description_pl"],
  programs: ["tag_pl", "title_pl", "desc_pl"],
  banners: [],
  tracks: ["country_pl", "description_pl"],
  media: ["title_pl", "tag_pl", "excerpt_pl"],
  terms: ["location_pl", "title_pl", "description_pl"],
  products: ["title_pl", "tag_pl", "excerpt_pl", "intro_pl", "theory_pl", "practice_pl", "learn_pl", "includes_pl", "places_pl",
    "packages_pl", "price_note_pl", "trip_dates_pl", "schedule_pl", "recap_pl"],
  ice_packages: ["name_pl", "sessions_pl", "desc_pl"],
  ice_windows: ["label_pl"],
  trip_packages: ["name_pl", "includes_pl", "note_pl"],
  trip_attractions: ["title_pl", "short_pl", "body_pl"],
  trip_points: ["title_pl", "note_pl"],
  posts: [],   // a post is translated after its save has been answered (translateRich) — writing stays fast
  popups: [],  // same: the rich text of a pop-up is translated in the background
};
const TABLES = Object.keys(PL_FIELDS);

// rows with their own public page: the address (slug) is normalised and must be free — same rule as src/lib/slug.js
const SLUG_TABLES: Record<string, { label: string; required: boolean }> = { products: { label: "title_pl", required: true }, cars: { label: "name", required: false }, posts: { label: "title_pl", required: true } };
const slugify = (v: unknown) => String(v ?? "").toLowerCase().replace(/ł/g, "l").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);

/* ---------------- blog ----------------
   The editor stores an article as HTML with one block (paragraph, heading, list, figure…) per line.
   The English version is produced after the save has been answered: title, category and lead in one
   request, the body block by block in small groups; the result is written only if the post has not
   been saved again in the meantime. */
const textOf = (html: unknown) => String(html ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const readingMin = (html: unknown) => Math.max(1, Math.round(textOf(html).split(" ").filter(Boolean).length / 200));
// The translator may only change the words. Every tag of a translated block is put back exactly as it was
// written (links, classes, image addresses — a model happily "translates" /kalendarz into /calendar); only
// an image's alt text keeps its translation. A block whose structure came back different stays Polish.
const OPEN_TAG = /<[a-zA-Z][^>]*>/g;
function lockTags(pl: string, en: string): string | null {
  const a = pl.match(OPEN_TAG) ?? [], b = en.match(OPEN_TAG) ?? [];
  const name = (t: string) => (t.match(/^<([a-zA-Z0-9]+)/)?.[1] ?? "").toLowerCase();
  if (a.length !== b.length || a.some((t, i) => name(t) !== name(b[i]))) return null;
  if ((pl.match(/<\//g) ?? []).length !== (en.match(/<\//g) ?? []).length) return null;
  let i = 0;
  return en.replace(OPEN_TAG, (t) => {
    const src = a[i++];
    const alt = t.match(/\salt="([^"]*)"/);
    return alt && /\salt="/.test(src) ? src.replace(/\salt="[^"]*"/, () => ` alt="${alt[1]}"`) : src;
  });
}
// What goes to the translator carries bare tags (<a>, <span>…): the attributes come back from the Polish
// block anyway (lockTags), and their quotes are what most often breaks the JSON the model answers with.
const bare = (html: string) => html.replace(/<([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g, (t, n) => (n.toLowerCase() === "img" ? t : `<${n}>`));
const POST_SHORT = ["title_pl", "tag_pl", "excerpt_pl"];
// tables whose rows carry a rich `body_pl` next to a few short texts — all translated after the save
const RICH: Record<string, string[]> = { posts: POST_SHORT, popups: ["eyebrow_pl", "title_pl", "btn_label_pl"] };
async function translateRich(table: string, post: any, short: string[], body: boolean) {
  try {
    const patch: Record<string, string> = {};
    const jobs: Promise<void>[] = [];
    if (short.length) jobs.push((async () => {
      const en = await translateBatch(short.map((f) => String(post[f] ?? "")), 40000);
      short.forEach((f, i) => { if (en[i]) patch[f.replace(/_pl$/, "_en")] = en[i] as string; });
    })());
    if (body && post.body_pl) {
      const blocks = String(post.body_pl).split("\n");
      const groups: number[][] = [];
      let cur: number[] = [], size = 0;
      blocks.forEach((b, i) => {
        if (!textOf(b)) return;                                 // images, dividers, embeds — nothing to translate
        if (cur.length && size + b.length > 1800) { groups.push(cur); cur = []; size = 0; }
        cur.push(i); size += b.length;
      });
      if (cur.length) groups.push(cur);
      const out = [...blocks];
      let done = 0;
      groups.forEach((g) => jobs.push((async () => {
        const en = await translateBatch(g.map((i) => bare(blocks[i])), 60000);
        g.forEach((i, k) => { const ok = en[k] ? lockTags(blocks[i], en[k] as string) : null; if (ok) { out[i] = ok; done++; } });
      })()));
      await Promise.all(jobs);
      if (done) patch.body_en = out.join("\n");
    } else await Promise.all(jobs);
    // a newer save of the same post wins — its own translation is already on the way
    if (Object.keys(patch).length) await db.from(table).update(patch).eq("id", post.id).eq("updated_at", post.updated_at);
  } catch (_) { /* best-effort: the page falls back to the Polish text */ }
}
// A new or changed post needs a fresh build (prerendered page, sitemap, RSS). With a GitHub token in the
// function secrets the deploy workflow is started right away; without one the nightly build picks it up.
async function triggerDeploy() {
  const token = Deno.env.get("GITHUB_DEPLOY_TOKEN");
  if (!token) return;
  const repo = Deno.env.get("GITHUB_REPO") ?? "damian-barabash/fra-strona";
  try {
    await fetch(`https://api.github.com/repos/${repo}/actions/workflows/deploy.yml/dispatches`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "fra-admin-api" },
      body: JSON.stringify({ ref: "main" }),
    });
  } catch (_) { /* the nightly build still publishes it */ }
}
const background = (p: Promise<unknown>) => { try { (globalThis as any).EdgeRuntime.waitUntil(p); } catch (_) { /* local run: let it float */ } };

const GCAL_TABLES = ["terms", "ice_windows", "products"];   // what the Google Calendar mirror is built from
/* ---------------- auth ---------------- */
type Admin = { id: string; login: string; name: string | null; role: string; perms: Record<string, boolean> | null; position?: string | null };
async function auth(req: Request): Promise<Admin | null> {
  const tok = (req.headers.get("x-admin-token") ?? "").trim();
  if (!tok) return null;
  const { data } = await db.from("admin_sessions").select("admin_id, expires_at").eq("token", tok).maybeSingle();
  if (!data || new Date(data.expires_at) < new Date()) return null;
  const { data: a } = await db.from("admins").select("id, login, name, role, perms, position").eq("id", data.admin_id).maybeSingle();
  return (a as Admin) ?? null;
}

/* ---------------- permissions ----------------
   'owner' (the moderator) can do everything; an 'admin' only what its perms jsonb allows.
   PERM_KEYS is the catalogue the panel shows as checkboxes. */
const PERM_KEYS = ["orders", "discounts", "messages", "settings", "content", "products", "cars", "terms", "tracks", "instructors", "blog", "admins"];
const isOwner = (a: Admin) => a.role === "owner";
const can = (a: Admin, perm: string) => isOwner(a) || !!a.perms?.[perm];
// which permission a table's CRUD needs
const TABLE_PERM: Record<string, string> = {
  cars: "cars", instructors: "instructors", tracks: "tracks", terms: "terms",
  events: "content", programs: "content", banners: "content", media: "content", popups: "content",
  products: "products", ice_packages: "products", ice_windows: "products", trip_packages: "products", trip_attractions: "products", trip_points: "products",
  posts: "blog",
};
// which permission a named action needs (prefix match); actions missing here are open to every admin (reads)
const ACTION_PERM: [RegExp, string][] = [
  [/^config\./, "settings"], [/^gcal\./, "settings"], [/^bookings\./, "orders"], [/^gifts\./, "orders"], [/^bw\./, "orders"], [/^discounts\./, "discounts"], [/^messages\./, "messages"], [/^content\./, "content"], [/^admins\./, "admins"],
];
const UPLOAD_PERMS = ["content", "products", "cars", "terms", "tracks", "instructors", "blog"];
function allowed(a: Admin, action: string, table: string): boolean {
  if (isOwner(a)) return true;
  if (action === "stats") return true;
  if (action === "media.upload") return UPLOAD_PERMS.some((p) => can(a, p));
  if (action === "logs.list") return false;
  const named = ACTION_PERM.find(([re]) => re.test(action));
  if (named) return can(a, named[1]);
  if (TABLE_PERM[table]) return can(a, TABLE_PERM[table]);
  return true;
}

/* ---------------- audit log ---------------- */
const MUTATING = /\.(upsert|delete|reorder|set|save|upload|markPaid|resendMail|fplSync|cancel|read|create|update|generate|release|sync|ship|unship|use|unuse|mode|check|settings)$/;
async function audit(req: Request, a: Admin, action: string, target: string | null, details: unknown) {
  try {
    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || null;
    await db.from("audit_log").insert({ admin_id: a.id, admin_login: a.login, admin_name: a.name, action, target, details: details ?? null, ip });
  } catch (_) { /* logging must never break the action */ }
}
// a short human label of a row for the log: title / name / label / login / key
const rowLabel = (r: any) => String(r?.title_pl ?? r?.name ?? r?.name_pl ?? r?.label_pl ?? r?.label ?? r?.login ?? r?.key ?? r?.slug ?? r?.id ?? "").slice(0, 120);
const ADMIN_SELECT = "id, login, name, role, perms, position, created_at";

/* ---------------- helpers ---------------- */
const num = (v: unknown) => { const n = parseInt(String(v ?? "").replace(/[^0-9]/g, ""), 10); return Number.isFinite(n) ? n : 0; };
const str = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);
const validEmail = (s: string) => /.+@.+\..+/.test(s);
const SESSIONS = [3, 6, 9];
const PRICE_COL: Record<number, string> = { 3: "price_3", 6: "price_6", 9: "price_9" };
const PRICE_COL_PZ: Record<number, string> = { 3: "price_3_poznan", 6: "price_6_poznan", 9: "price_9_poznan" };
const CUSTOM_KEY: Record<number, string> = { 3: "flota.custom.p3", 6: "flota.custom.p6", 9: "flota.custom.p9" };
const CUSTOM_KEY_PZ: Record<number, string> = { 3: "flota.custom.p3_pozn", 6: "flota.custom.p6_pozn", 9: "flota.custom.p9_pozn" };

// only our own domains may host the "thank you" page the gateway sends the payer back to
function returnOrigin(o: unknown) {
  const s = String(o ?? "");
  if (/^https:\/\/([a-z0-9-]+\.)*fastlineracingacademy\.pl$/i.test(s)) return s;
  if (/^http:\/\/localhost(:\d+)?$/i.test(s)) return s;
  if (/^https:\/\/[a-z0-9-]+\.github\.io$/i.test(s)) return s;
  return SITE;
}
async function eurRate() { const v = parseFloat((await cfg("eur_pln", "4.35")).replace(",", ".")); return Number.isFinite(v) && v > 0 ? v : 4.35; }
const shortDesc = (o: any) => {
  const what = isCard(o) ? o.car_name : o.kind === "voucher" ? `Voucher: ${o.car_name}` : (o.car_name || o.product_name || "");
  return `Fastline Racing Academy #${o.number} - ${what}${o.sessions ? ` - ${o.sessions} sesji` : ""}`.slice(0, 120);
};
const phoneOf = (s: string) => { const d = s.replace(/[^\d+]/g, ""); return /^\+?\d{9,15}$/.test(d) ? d : undefined; };

/** Insert the pending booking and open the Tpay transaction. Returns what the browser needs. */
async function startPayment(rowIn: Record<string, unknown>, p: any, opts: { test?: boolean } = {}) {
  const row: Record<string, unknown> = { ...rowIn, id: crypto.randomUUID(), status: "pending", lang: p.lang === "en" ? "en" : "pl" };
  const trackHint = row._track; delete row._track;   // only for matching a voucher code, not a column
  // list prices are net — the gateway charges gross (23% VAT), converted to PLN for EUR trips
  // except Lapland: its package prices are entered gross (VAT included) — keep the gross, derive the net
  row.vat_rate = VAT_RATE;
  if (row.product_slug === "ice-driving-laponia") {
    row.total_gross = round2(Number(row.total));
    row.total = round2(Number(row.total) / (1 + VAT_RATE));
  } else row.total_gross = gross(Number(row.total));
  if (row.currency === "EUR") row.amount_pln = round2(Number(row.total_gross) * (await eurRate()));
  else row.amount_pln = Number(row.total_gross);
  // printed holiday voucher sent to an InPost locker — a PLN net fee on top of the product
  if (Number(row.delivery_fee) > 0) row.amount_pln = round2(Number(row.amount_pln) + gross(Number(row.delivery_fee)));

  // discount code: checked again here (the browser's word means nothing), reserved for this order before
  // it exists, spent when the order is paid. Worth one person's place on multi-person orders.
  let code: Code | null = null;
  if (p.discount_code) {
    code = await findCode(String(p.discount_code));
    const why = !code ? "notfound" : stateOf(code, String(row.email)) ?? (fits(code, { ...row, _track: trackHint }) ? null : "target");
    if (why) return json({ ok: false, discount_error: true, reason: why, error: REASON[why] }, 409);
    const base = Number(row.amount_pln), persons = Math.max(1, Number(row.persons) || 1);
    const off = offFor(code!, base, round2(base / persons));
    if (!(await reserve(code!, row.id as string, String(row.email)))) return json({ ok: false, discount_error: true, reason: "reserved", error: REASON.reserved }, 409);
    Object.assign(row, { discount_id: code!.id, discount_code: code!.code, discount_pln: off, amount_pln: round2(base - off) });
    // what is booked with a TEST holiday voucher is a test order too (only the customer gets an e-mail)
    if ((code as any).batch === "voucher-test") Object.assign(row, { is_test: true, meta: { ...((row.meta as any) || {}), gift_test: true } });
  }

  const { data: o, error } = await db.from("bookings").insert(row).select("*").single();
  if (error) { if (code) await release(row.id as string); return json({ ok: false, error: error.message }, 500); }

  // the code covers everything — no gateway, the order is paid right away
  if (code && Number(o.amount_pln) <= 0) {
    const r = await fulfillOrder(o.id, 0, "kod rabatowy");
    return json({ ok: true, id: o.id, number: o.number, paid: true, free: true, status: r.order?.status });
  }

  // the holiday page in test mode: no gateway, the voucher is created (and e-mailed) right away
  if (opts.test) {
    const r = await fulfillOrder(o.id, 0, "test");
    return json({ ok: true, id: o.id, number: o.number, paid: true, test: true, status: r.order?.status, voucher_code: r.order?.voucher_code });
  }

  if (TEST_PAYMENTS || !tpayConfigured()) {
    if (!TEST_PAYMENTS) console.error("checkout: Tpay not configured");
    if (TEST_PAYMENTS) { await fulfillOrder(o.id, o.amount_pln, "test"); return json({ ok: true, id: o.id, number: o.number, test: true, paid: true }); }
    return json({ ok: false, error: "payments not configured", id: o.id }, 500);
  }
  const back = returnOrigin(p.return_origin);
  try {
    const tr = await tpayCreateTransaction({
      amountGrosze: Math.round(Number(o.amount_pln) * 100),
      description: shortDesc(o),
      hiddenDescription: o.id,
      payerEmail: o.email as string, payerName: o.full_name as string, payerPhone: phoneOf(String(o.phone || "")),
      notificationUrl: `${SUPA}/functions/v1/tpay-notify`,
      successUrl: `${back}/platnosc?order=${o.id}`,
      errorUrl: `${back}/platnosc?order=${o.id}&error=1`,
      lang: row.lang as string,
    });
    await db.from("bookings").update({ tpay_id: tr.transactionId, tpay_title: tr.title, payment_url: tr.transactionPaymentUrl }).eq("id", o.id);
    return json({ ok: true, id: o.id, number: o.number, payment_url: tr.transactionPaymentUrl, total: o.total, total_gross: o.total_gross, vat_rate: o.vat_rate, currency: o.currency, amount_pln: o.amount_pln });
  } catch (e) {
    console.error("checkout: tpay", e);
    await db.from("bookings").update({ payment_error: String(e).slice(0, 300) }).eq("id", o.id);
    return json({ ok: false, error: "Bramka płatności nie odpowiada — spróbuj ponownie za chwilę.", id: o.id }, 502);
  }
}
function payerOf(p: any) {
  const full_name = str(p.full_name, 120), email = str(p.email, 160), phone = str(p.phone, 60);
  if (!full_name || !email || !phone) return { err: "missing data" };
  if (!validEmail(email)) return { err: "bad email" };
  const inv = invoiceOf(p.invoice); if ("err" in inv) return { err: inv.err };
  return { full_name, email, phone, note: str(p.note, 1000), invoice: inv.invoice };
}

/* ---------------- faktura VAT na firmę ---------------- */
// NIP: 10 digits, the last one is the checksum (weights 6,5,7,2,3,4,5,6,7, modulo 11) — same as src/lib/invoice.js
const normNip = (v: unknown) => String(v ?? "").replace(/^\s*PL/i, "").replace(/[\s-]/g, "");
function nipValid(nip: string) {
  if (!/^\d{10}$/.test(nip)) return false;
  const sum = [6, 5, 7, 2, 3, 4, 5, 6, 7].reduce((s, k, i) => s + k * Number(nip[i]), 0) % 11;
  return sum !== 10 && sum === Number(nip[9]);
}
/** Invoice data from the configurator: null = no invoice, { err } = something to fix. */
function invoiceOf(raw: any): { invoice: Record<string, string> | null } | { err: string } {
  if (!raw || typeof raw !== "object") return { invoice: null };
  const t = (v: unknown, max: number) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);
  const inv = { nip: normNip(raw.nip), company: t(raw.company, 200), street: t(raw.street, 200), postal: t(raw.postal, 6), city: t(raw.city, 100) };
  if (!nipValid(inv.nip)) return { err: "Nieprawidłowy NIP — sprawdź cyfry." };
  if (!inv.company) return { err: "Podaj nazwę firmy do faktury." };
  if (!inv.street || !inv.city) return { err: "Podaj adres firmy do faktury." };
  if (!/^\d{2}-\d{3}$/.test(inv.postal)) return { err: "Kod pocztowy w formacie 00-000." };
  return { invoice: inv };
}

// MF register answers are kept in the instance memory — the public API has a daily request limit
const nipCache = new Map<string, { at: number; data: Record<string, unknown> }>();
/* PUBLIC: company name + address for a NIP from the MF "Biała lista podatników VAT" (no key needed).
   Only a suggestion for the form — the customer can change everything, checkout checks the data again. */
async function nipLookup(p: any) {
  const nip = normNip(p.nip);
  if (!nipValid(nip)) return json({ ok: false, reason: "bad", error: "Nieprawidłowy NIP" }, 400);
  const hit = nipCache.get(nip);
  if (hit && Date.now() - hit.at < 6 * 3600 * 1000) return json(hit.data);
  let res: Response;
  try {
    res = await fetch(`https://wl-api.mf.gov.pl/api/search/nip/${nip}?date=${new Date().toISOString().slice(0, 10)}`, { signal: AbortSignal.timeout(6000) });
  } catch { return json({ ok: false, reason: "down", error: "Rejestr MF nie odpowiada" }, 502); }
  const body = await res.json().catch(() => null);
  const subj = body?.result?.subject;
  if (!subj) return json({ ok: false, reason: res.ok || res.status === 400 || res.status === 404 ? "notfound" : "down", error: "Nie znaleziono firmy" }, res.ok ? 404 : 502);
  // the address comes as "ULICA 12, 00-916 MIASTO"
  const addr = String(subj.workingAddress || subj.residenceAddress || "");
  const m = addr.match(/^(.*),\s*(\d{2}-\d{3})\s+(.+)$/);
  const data = { ok: true, nip, company: subj.name || "", vat_status: subj.statusVat || "", street: m ? m[1] : addr, postal: m ? m[2] : "", city: m ? m[3] : "" };
  nipCache.set(nip, { at: Date.now(), data });
  return json(data);
}

/* ---------------- PUBLIC: checkout flows ---------------- */
async function createBooking(p: any) {
  const sessions = parseInt(p.sessions, 10);
  if (!SESSIONS.includes(sessions)) return json({ ok: false, error: "bad sessions" }, 400);
  const payer = payerOf(p); if ("err" in payer) return json({ ok: false, error: payer.err }, 400);

  let poznan = false;
  let termLabel = str(p.term_label, 200);
  if (p.term_id) {
    const { data: term } = await db.from("terms").select("track, date, time, location_pl").eq("id", p.term_id).maybeSingle();
    if (term) { poznan = term.track === "poznan"; if (!termLabel) termLabel = `${term.location_pl || term.track} · ${term.date} · ${term.time}`; }
  } else if (p.track) poznan = String(p.track) === "poznan";

  const isCustom = !!p.is_custom;
  let total = 0, carName = str(p.car_name, 120), carId: string | null = null;
  if (isCustom) {
    const { data } = await db.from("content").select("pl").eq("key", (poznan ? CUSTOM_KEY_PZ : CUSTOM_KEY)[sessions]).maybeSingle();
    total = num(data?.pl); if (!carName) carName = "Własne auto";
  } else {
    if (!p.car_id) return json({ ok: false, error: "no car" }, 400);
    const col = (poznan ? PRICE_COL_PZ : PRICE_COL)[sessions];
    const { data: car } = await db.from("cars").select(`name, ${col}`).eq("id", p.car_id).maybeSingle();
    if (!car) return json({ ok: false, error: "car not found" }, 404);
    total = num((car as any)[col]); carName = (car as any).name; carId = p.car_id;
  }
  if (!total) return json({ ok: false, error: "no price" }, 400);
  return startPayment({ kind: "track", car_id: carId, car_name: carName, is_custom: isCustom, sessions, term_id: p.term_id ?? null, term_label: termLabel, ...payer, total, currency: "PLN", _track: poznan ? "poznan" : "lodz" }, p);
}

async function createIceBooking(p: any) {
  const payer = payerOf(p); if ("err" in payer) return json({ ok: false, error: payer.err }, 400);
  const persons = Math.min(10, Math.max(1, parseInt(p.persons, 10) || 1));
  const { data: pkg } = await db.from("ice_packages").select("*").eq("id", p.package_id ?? "").maybeSingle();
  if (!pkg) return json({ ok: false, error: "package not found" }, 404);
  const { data: win } = await db.from("ice_windows").select("*").eq("id", p.window_id ?? "").maybeSingle();
  if (!win) return json({ ok: false, error: "window not found" }, 404);
  const days = Math.max(1, pkg.days ?? 1);
  const start = String(p.date_from ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return json({ ok: false, error: "bad date" }, 400);
  const end = new Date(start + "T00:00:00"); end.setDate(end.getDate() + days - 1);
  const endIso = end.toISOString().slice(0, 10);
  if (start < win.date_from || endIso > win.date_to) return json({ ok: false, error: "date outside window" }, 400);
  // days marked sold out in the panel — no stay may touch one
  const sold = new Set(((win.sold_out ?? []) as string[]).map((d) => String(d).slice(0, 10)));
  for (let i = 0; i < days; i++) {
    const d = new Date(start + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + i);
    if (sold.has(d.toISOString().slice(0, 10))) return json({ ok: false, error: "Wybrany termin jest już wyprzedany — wybierz inny dzień." }, 409);
  }
  const total = (pkg.price ?? 0) * persons;
  return startPayment({
    kind: "ice", product_slug: "ice-driving-laponia", package_id: pkg.id, package_name: pkg.name_pl, days, persons,
    date_from: start, date_to: endIso, car_name: "Ice Driving Experience — Laponia",
    term_label: `${pkg.name_pl} · ${start} – ${endIso} · ${persons} os.`, ...payer, total, currency: pkg.currency ?? "EUR",
  }, p);
}

async function createProductBooking(p: any) {
  const payer = payerOf(p); if ("err" in payer) return json({ ok: false, error: payer.err }, 400);
  const { data: prod } = await db.from("products").select("slug, title_pl, price, currency, buy_direct, packages_pl, is_test").eq("slug", String(p.product_slug ?? "")).maybeSingle();
  if (!prod || !prod.buy_direct) return json({ ok: false, error: "product not for sale" }, 404);
  // variants = package lines like "Alpine A110S — 999 zł netto · …" (Race Taxi); the price comes from the chosen line
  const variants = String(prod.packages_pl ?? "").split("\n").map((l: string) => l.trim()).filter((l: string) => l && !l.startsWith("## ")).map((l: string) => {
    const m = l.match(/^(.+?)\s*[—–-]\s*(\d[\d\s]*)\s*zł/i); return m ? { name: m[1].trim(), price: parseInt(m[2].replace(/\s/g, ""), 10) } : null;
  }).filter(Boolean) as { name: string; price: number }[];
  let total = Number(prod.price) || 0, variantName = "";
  if (variants.length) {
    const v = variants.find((x) => x.name === String(p.variant ?? "")) ?? variants[0];
    total = v.price; variantName = v.name;
  }
  if (!total) return json({ ok: false, error: "product not for sale" }, 404);
  const label = variantName ? `${prod.title_pl} — ${variantName}` : prod.title_pl;
  return startPayment({
    kind: "product", is_test: !!prod.is_test, product_slug: prod.slug, product_name: prod.title_pl, car_name: variantName || prod.title_pl, term_label: label, persons: 1, package_name: variantName || null,
    ...payer, total, currency: prod.currency ?? "PLN",
  }, p);
}

async function createTripBooking(p: any) {
  const payer = payerOf(p); if ("err" in payer) return json({ ok: false, error: payer.err }, 400);
  const persons = Math.min(10, Math.max(1, parseInt(p.persons, 10) || 1));
  const { data: pkg } = await db.from("trip_packages").select("*").eq("id", p.package_id ?? "").maybeSingle();
  if (!pkg || pkg.visible === false) return json({ ok: false, error: "package not found" }, 404);
  const { data: prod } = await db.from("products").select("slug, title_pl, trip_status").eq("slug", pkg.product_slug).maybeSingle();
  if (!prod) return json({ ok: false, error: "trip not found" }, 404);
  if (prod.trip_status === "past") return json({ ok: false, error: "trip already finished" }, 400);
  const total = (pkg.price ?? 0) * persons;
  return startPayment({
    kind: "trip", product_slug: prod.slug, product_name: prod.title_pl, trip_package_id: pkg.id, package_name: pkg.name_pl, persons,
    car_name: `${prod.title_pl} — ${pkg.name_pl}`, term_label: `${prod.title_pl} · ${pkg.name_pl} · ${persons} os.`,
    ...payer, total, currency: pkg.currency ?? "EUR",
  }, p);
}

// Gift voucher: a car + package (Łódź price set) or "własne auto"; the code is issued after payment.
async function createVoucherBooking(p: any) {
  const payer = payerOf(p); if ("err" in payer) return json({ ok: false, error: payer.err }, 400);
  const sessions = parseInt(p.sessions, 10);
  if (!SESSIONS.includes(sessions)) return json({ ok: false, error: "bad sessions" }, 400);
  const poznan = String(p.track) === "poznan";
  let total = 0, carName = "", carId: string | null = null;
  if (p.is_custom) {
    const { data } = await db.from("content").select("pl").eq("key", (poznan ? CUSTOM_KEY_PZ : CUSTOM_KEY)[sessions]).maybeSingle();
    total = num(data?.pl); carName = "Własne auto";
  } else {
    const col = (poznan ? PRICE_COL_PZ : PRICE_COL)[sessions];
    const { data: car } = await db.from("cars").select(`name, ${col}`).eq("id", p.car_id ?? "").maybeSingle();
    if (!car) return json({ ok: false, error: "car not found" }, 404);
    total = num((car as any)[col]); carName = (car as any).name; carId = p.car_id;
  }
  if (!total) return json({ ok: false, error: "no price" }, 400);
  return startPayment({
    kind: "voucher", car_id: carId, car_name: carName, is_custom: !!p.is_custom, sessions,
    term_label: `Voucher · ${carName} · ${sessions} sesji · ${poznan ? "Poznań" : "Łódź"}`,
    voucher_for: str(p.voucher_for, 120), voucher_message: str(p.voucher_message, 600),
    ...payer, total, currency: "PLN",
  }, p);
}


/* ---------------- VOUCHERY ŚWIĄTECZNE (/swieta-2026) ----------------
   A gift voucher for any product sold online. The browser sends what was chosen; the price, the label
   printed on the voucher and the redemption target are worked out here. Paid → fulfillOrder issues the code. */
const GIFT_CAMPAIGN = "swieta-2026";
const PKG_NAME: Record<number, string> = { 3: "EXPERIENCE", 6: "SPORT", 9: "PERFORMANCE" };
const todayWaw = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" });
const sessWord = (n: number) => (n === 3 ? "3 sesje" : `${n} sesji`);
async function giftMode() { return (await cfg("gift_mode", "test")) === "live" ? "live" : "test"; }
/* the whole holiday campaign (pop-up, page, configurator) has one switch: content sw.on — "0" = closed */
async function swOn() { return String((await db.from("content").select("pl").eq("key", "sw.on").maybeSingle()).data?.pl ?? "1") !== "0"; }
const HEELS_NAME: Record<string, string> = { basic: "BASIC", premium: "PREMIUM PORSCHE" };
async function giftFee() { const v = parseFloat((await cfg("gift_inpost_net", "50")).replace(",", ".")); return Number.isFinite(v) && v >= 0 ? v : 50; }

type GiftItem = { total: number; currency: string; label: string; carName: string; productName: string; packageName: string | null; sessions: number | null; target: Record<string, unknown>; termId?: string | null; dateFrom?: string | null; productSlug?: string | null; packageId?: string | null; tripPackageId?: string | null };
async function giftItem(g: any): Promise<GiftItem | { err: string }> {
  const kind = String(g?.kind ?? "");
  if (kind === "track") {
    const sessions = parseInt(g.sessions, 10);
    if (!SESSIONS.includes(sessions)) return { err: "Wybierz pakiet 3, 6 lub 9 sesji." };
    let poznan = String(g.track) === "poznan", termId: string | null = null, termTxt = "";
    if (g.term_id) {
      const { data: term } = await db.from("terms").select("id, track, date, time, location_pl, visible").eq("id", g.term_id).maybeSingle();
      if (!term || term.visible === false || String(term.date) < todayWaw()) return { err: "Ten termin nie jest już dostępny — wybierz inny albo voucher bez daty." };
      termId = term.id; poznan = term.track === "poznan"; termTxt = `${String(term.date).split("-").reverse().join(".")}${term.time ? ` ${term.time}` : ""}`;
    }
    let total = 0, carName = "", carId: string | null = null;
    if (g.is_custom) {
      const { data } = await db.from("content").select("pl").eq("key", (poznan ? CUSTOM_KEY_PZ : CUSTOM_KEY)[sessions]).maybeSingle();
      total = num(data?.pl); carName = "Własne auto";
    } else {
      const col = (poznan ? PRICE_COL_PZ : PRICE_COL)[sessions];
      const { data: car } = await db.from("cars").select(`id, name, visible, category, ${col}`).eq("id", g.car_id ?? "").maybeSingle();
      if (!car || (car as any).visible === false || (car as any).category === "race") return { err: "Wybierz auto." };
      total = num((car as any)[col]); carName = (car as any).name; carId = (car as any).id;
    }
    if (!total) return { err: "Brak ceny dla tego wyboru." };
    const track = poznan ? "poznan" : "lodz";
    const label = `Szkolenie jazdy sportowej na torze · ${carName} · Pakiet ${PKG_NAME[sessions]} — ${sessWord(sessions)} · ${poznan ? "Tor Poznań" : "Tor Łódź"}${termTxt ? ` · ${termTxt}` : ""}`;
    return { total, currency: "PLN", label, carName, productName: "SZKOLENIE JAZDY SPORTOWEJ NA TORZE", packageName: `${PKG_NAME[sessions]} — ${sessWord(sessions)}`, sessions,
      target: { kind: "track", car_id: g.is_custom ? "own" : carId, sessions, track, term_id: termId, label }, termId };
  }
  if (kind === "ice") {
    const { data: pkg } = await db.from("ice_packages").select("*").eq("id", g.package_id ?? "").maybeSingle();
    if (!pkg || pkg.visible === false) return { err: "Wybierz pakiet Laponii." };
    let dateFrom: string | null = null;
    if (g.date_from) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(g.date_from))) return { err: "Zła data." };
      const { data: wins } = await db.from("ice_windows").select("date_from, date_to, sold_out, visible").eq("visible", true);
      const days = Math.max(1, pkg.days ?? 1);
      const end = new Date(g.date_from + "T00:00:00Z"); end.setUTCDate(end.getUTCDate() + days - 1);
      const endIso = end.toISOString().slice(0, 10);
      const ok = (wins ?? []).some((w: any) => g.date_from >= w.date_from && endIso <= w.date_to && !((w.sold_out ?? []) as string[]).some((d) => String(d) >= g.date_from && String(d) <= endIso));
      if (!ok) return { err: "Ten termin w Laponii nie jest dostępny — wybierz inny dzień." };
      dateFrom = g.date_from;
    }
    const label = `Ice Driving Experience — Laponia · ${pkg.name_pl}${dateFrom ? ` · od ${dateFrom.split("-").reverse().join(".")}` : ""}`;
    return { total: Number(pkg.price) || 0, currency: pkg.currency ?? "EUR", label, carName: "Ice Driving Experience — Laponia", productName: "ICE DRIVING EXPERIENCE — LAPONIA", packageName: pkg.name_pl, sessions: null,
      target: { kind: "ice", package_id: pkg.id, date_from: dateFrom, label }, dateFrom, productSlug: "ice-driving-laponia", packageId: pkg.id };
  }
  if (kind === "product") {
    const { data: prod } = await db.from("products").select("slug, title_pl, price, currency, buy_direct, packages_pl, is_test, theme, visible").eq("slug", String(g.slug ?? "")).maybeSingle();
    if (!prod || !prod.buy_direct || prod.is_test || prod.visible === false || prod.theme === "wyprawa") return { err: "Ten produkt nie jest dostępny." };
    const variants = String(prod.packages_pl ?? "").split("\n").map((l: string) => l.trim()).filter((l: string) => l && !l.startsWith("## ")).map((l: string) => {
      const m = l.match(/^(.+?)\s*[—–-]\s*(\d[\d\s]*)\s*zł/i); return m ? { name: m[1].trim(), price: parseInt(m[2].replace(/\s/g, ""), 10) } : null;
    }).filter(Boolean) as { name: string; price: number }[];
    let total = Number(prod.price) || 0, variant = "";
    if (variants.length) { const v = variants.find((x) => x.name === String(g.variant ?? "")) ?? variants[0]; total = v.price; variant = v.name; }
    if (!total) return { err: "Ten produkt nie jest dostępny." };
    const label = `${prod.title_pl}${variant ? ` · ${variant}` : ""}`;
    return { total, currency: prod.currency ?? "PLN", label, carName: variant || prod.title_pl, productName: prod.title_pl, packageName: variant || null, sessions: null,
      target: { kind: "product", slug: prod.slug, variant: variant || null, label }, productSlug: prod.slug };
  }
  if (kind === "heels") {
    // Heels on the Track — only on the holiday page; prices are the ones from heelsonthetrack.pl (content bw.heels.*, per person, net)
    const pkg = g.package === "premium" ? "premium" : g.package === "basic" ? "basic" : "";
    if (!pkg) return { err: "Wybierz pakiet Heels on the Track." };
    const total = num((await db.from("content").select("pl").eq("key", `bw.heels.${pkg}`).maybeSingle()).data?.pl);
    if (!total) return { err: "Brak ceny pakietu." };
    let termId: string | null = null, termTxt = "";
    if (g.term_id) {
      const { data: t } = await db.from("terms").select("id, track, date, time, type, location_pl, visible").eq("id", g.term_id).maybeSingle();
      if (!t || t.visible === false || String(t.date) < todayWaw() || t.type !== "heels") return { err: "Ten termin nie jest już dostępny — wybierz inny albo voucher bez daty." };
      termId = t.id; termTxt = `${t.location_pl || (t.track === "poznan" ? "Tor Poznań" : "Tor Łódź")} · ${String(t.date).split("-").reverse().join(".")}${t.time ? ` ${t.time}` : ""}`;
    }
    const label = `Heels on the Track · Pakiet ${HEELS_NAME[pkg]}${termTxt ? ` · ${termTxt}` : ""}`;
    return { total, currency: "PLN", label, carName: `Heels on the Track — ${HEELS_NAME[pkg]}`, productName: "HEELS ON THE TRACK", packageName: `Pakiet ${HEELS_NAME[pkg]}`, sessions: null,
      target: { kind: "heels", package: pkg, term_id: termId, label }, termId, productSlug: "heels-on-the-track" };
  }
  if (kind === "trip") {
    const { data: pkg } = await db.from("trip_packages").select("*").eq("id", g.package_id ?? "").maybeSingle();
    if (!pkg || pkg.visible === false) return { err: "Wybierz pakiet wyprawy." };
    const { data: prod } = await db.from("products").select("slug, title_pl, trip_status, visible, date_from").eq("slug", pkg.product_slug).maybeSingle();
    if (!prod || prod.visible === false || prod.trip_status === "past" || (prod.date_from && String(prod.date_from) < todayWaw())) return { err: "Ta wyprawa nie jest już dostępna." };
    const label = `${prod.title_pl} · ${pkg.name_pl}`;
    return { total: Number(pkg.price) || 0, currency: pkg.currency ?? "EUR", label, carName: label, productName: prod.title_pl, packageName: pkg.name_pl, sessions: null,
      target: { kind: "trip", package_id: pkg.id, slug: prod.slug, label }, productSlug: prod.slug, tripPackageId: pkg.id };
  }
  return { err: "Wybierz prezent." };
}

async function createGiftBooking(p: any, req: Request) {
  if (!(await swOn())) return json({ ok: false, error: "Akcja świąteczna jest zakończona." }, 409);
  const payer = payerOf(p); if ("err" in payer) return json({ ok: false, error: payer.err }, 400);
  const item = await giftItem(p.gift); if ("err" in item) return json({ ok: false, error: item.err }, 400);
  if (!item.total) return json({ ok: false, error: "Brak ceny." }, 400);
  const forName = str(p.voucher_for, 40).replace(/\s+/g, " ");
  if (forName.length < 2) return json({ ok: false, error: "Wpisz imię osoby obdarowanej." }, 400);
  const delivery = p.delivery === "inpost" ? "inpost" : "email";
  let deliveryData: Record<string, string> | null = null, fee = 0;
  if (delivery === "inpost") {
    const locker = String(p.delivery_data?.locker ?? "").toUpperCase().replace(/\s+/g, "").slice(0, 12);
    const phone = str(p.delivery_data?.phone, 30), name = str(p.delivery_data?.name, 120);
    if (!/^[A-Z]{3}[0-9]{1,4}[A-Z]{0,3}$/.test(locker)) return json({ ok: false, error: "Podaj kod Paczkomatu InPost (np. WAW01M)." }, 400);
    if (!phoneOf(phone)) return json({ ok: false, error: "Podaj numer telefonu do powiadomień InPost." }, 400);
    deliveryData = { locker, phone, name: name || payer.full_name, address: str(p.delivery_data?.address, 160) }; fee = await giftFee();
  }
  const mode = await giftMode();
  const test = mode === "test";
  if (test) {
    // nobody pays in test mode — keep a lid on how many free vouchers a stranger could mint
    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "?";
    const since = new Date(Date.now() - 3600e3).toISOString();
    const { count } = await db.from("bookings").select("id", { count: "exact", head: true }).eq("voucher_campaign", GIFT_CAMPAIGN).eq("is_test", true).gte("created_at", since);
    if ((count ?? 0) >= 40) return json({ ok: false, error: "Za dużo testowych voucherów w ostatniej godzinie — spróbuj później." }, 429);
    console.log("gift test voucher from", ip);
  }
  return startPayment({
    kind: "voucher", voucher_campaign: GIFT_CAMPAIGN, voucher_target: item.target, is_test: test, meta: test ? { gift_test: true } : null,
    car_id: (item.target as any).car_id && (item.target as any).car_id !== "own" ? (item.target as any).car_id : null, is_custom: (item.target as any).car_id === "own",
    car_name: item.carName, product_name: item.productName, package_name: item.packageName, sessions: item.sessions, persons: 1,
    product_slug: item.productSlug ?? null, package_id: item.packageId ?? null, trip_package_id: item.tripPackageId ?? null,
    term_id: item.termId ?? null, date_from: item.dateFrom ?? null, term_label: item.label,
    voucher_for: forName, delivery, delivery_fee: fee, delivery_data: deliveryData,
    ...payer, total: item.total, currency: item.currency,
  }, p, { test });
}

/* ---------------- GIFT CARD (/gift-card) ----------------
   A card for a NET amount (950–100 000 zł), charged with 23% VAT on top. Always a real Tpay payment — the holiday page's test mode does not apply:
   a free card would be free money. Paid → fulfillOrder issues an "amount" code with a balance and e-mails the PDF. */
async function createGiftCardBooking(p: any) {
  const amount = Number(p.amount);
  if (!Number.isInteger(amount) || amount < CARD_MIN || amount > CARD_MAX) return json({ ok: false, error: `Kwota karty: od ${CARD_MIN} do ${CARD_MAX} zł netto.` }, 400);
  const forName = str(p.voucher_for, 40).replace(/\s+/g, " ");
  if (forName.length < 2) return json({ ok: false, error: "Wpisz, dla kogo jest karta." }, 400);
  const full_name = str(p.full_name, 120), email = str(p.email, 160);
  if (full_name.length < 2) return json({ ok: false, error: "Podaj swoje imię i nazwisko." }, 400);
  if (!validEmail(email)) return json({ ok: false, error: "Podaj poprawny adres e-mail." }, 400);
  let delivery = "email", fee = 0, phone = "", deliveryData: Record<string, string> | null = null;
  if (p.delivery === "inpost") {
    const locker = String(p.delivery_data?.locker ?? "").toUpperCase().replace(/\s+/g, "").slice(0, 12);
    phone = str(p.delivery_data?.phone, 30);
    if (!/^[A-Z]{3}[0-9]{1,4}[A-Z]{0,3}$/.test(locker)) return json({ ok: false, error: "Wybierz Paczkomat InPost." }, 400);
    if (!phoneOf(phone)) return json({ ok: false, error: "Podaj numer telefonu do powiadomień InPost." }, 400);
    delivery = "inpost"; fee = await giftFee();
    deliveryData = { locker, phone, name: full_name, address: str(p.delivery_data?.address, 160) };
  }
  // never charge more than the page showed (an old tab from before VAT was added, a changed delivery fee)
  if (round2(Number(p.to_pay)) !== round2(gross(amount) + gross(fee))) return json({ ok: false, error: "Kwota do zapłaty się zmieniła. Odśwież stronę i spróbuj ponownie." }, 409);
  const label = `Gift Card ${cardAmount(amount).replace("ZŁ", "zł")}`;
  return startPayment({
    kind: "voucher", voucher_campaign: GIFT_CARD, voucher_target: { kind: "amount", amount, label },
    car_name: label, product_name: "GIFT CARD", term_label: label, persons: 1,
    voucher_for: forName, delivery, delivery_fee: fee, delivery_data: deliveryData,
    full_name, email, phone, total: amount, currency: "PLN",
  }, { ...p, discount_code: undefined });   // a card is not bought with a code
}

/* ---------------- BLACK FRIDAY WEEKS (/black-week) ----------------
   Normal price, normal Tpay payment — the order only carries the campaign and the gifts to hand over.
   The switch (content bw.on) closes the configurator and the pop-up; the server refuses orders while it is off. */
async function createBwBooking(p: any) {
  if (!(await bwOn())) return json({ ok: false, error: "Promocja Black Friday Weeks jest zakończona." }, 409);
  const payer = payerOf(p); if ("err" in payer) return json({ ok: false, error: payer.err }, 400);
  const item = await bwItem(p.bw); if ("err" in item) return json({ ok: false, error: item.err }, 400);
  const product = String(p.bw?.product);
  // bought as a gift: a voucher with the recipient's name, its code is issued after payment
  let voucher: { for: string } | null = null;
  if (p.bw?.mode === "gift") {
    const name = str(p.bw?.gift_for, 40).replace(/\s+/g, " ");
    if (name.length < 2) return json({ ok: false, error: "Wpisz imię osoby obdarowanej." }, 400);
    voucher = { for: name };
  }
  // a gift voucher can also be printed and sent to an InPost locker (same fee as the holiday page)
  let delivery = "email", deliveryData: Record<string, string> | null = null, fee = 0;
  const gifts = item.gifts.map((g) => ({ ...g, done: !!g.done }));
  if (voucher && p.delivery === "inpost") {
    const locker = String(p.delivery_data?.locker ?? "").toUpperCase().replace(/\s+/g, "").slice(0, 12);
    const phone = str(p.delivery_data?.phone, 30), name = str(p.delivery_data?.name, 120);
    if (!/^[A-Z]{3}[0-9]{1,4}[A-Z]{0,3}$/.test(locker)) return json({ ok: false, error: "Wybierz Paczkomat InPost." }, 400);
    if (!phoneOf(phone)) return json({ ok: false, error: "Podaj numer telefonu do powiadomień InPost." }, 400);
    delivery = "inpost"; fee = await giftFee();
    deliveryData = { locker, phone, name: name || payer.full_name, address: str(p.delivery_data?.address, 160) };
    gifts.push({ id: "inpost", label: `Wydrukować voucher dla ${voucher.for} i wysłać do Paczkomatu ${locker}${deliveryData.address ? ` (${deliveryData.address})` : ""} · ${deliveryData.name} · ${phone}`, done: false } as any);
  }
  return startPayment({
    ...item.row, ...payer, promo: BW, voucher_for: voucher?.for ?? null, delivery: voucher ? delivery : null, delivery_fee: fee, delivery_data: deliveryData,
    promo_data: { product, title: item.title, options: item.options, voucher, gifts },
  }, { ...p, discount_code: undefined });   // a gift campaign — no discount codes on top
}

/* ADMIN: the Black Week list (checklist of gifts per order), the switch and its settings */
async function bwAdmin(action: string, p: any, me: Admin): Promise<Response> {
  const content = async (k: string) => (await db.from("content").select("pl").eq("key", k).maybeSingle()).data?.pl ?? "";
  if (action === "bw.list") {
    const { data: rows, error } = await db.from("bookings").select("*").eq("promo", BW).order("created_at", { ascending: false }).limit(2000);
    if (error) return json({ ok: false, error: error.message }, 500);
    return json({ ok: true, on: await bwOn(), heels_basic: num(await content("bw.heels.basic")), heels_premium: num(await content("bw.heels.premium")), bw_to: await cfg("bw_to", "mariusz.miekos@greywolfgroup.pl"), rows: rows ?? [] });
  }
  if (action === "bw.mode" || action === "bw.settings") {
    if (!can(me, "settings")) return json({ ok: false, error: "forbidden", perm: true }, 403);
    const put = (key: string, pl: string) => db.from("content").upsert({ key, pl, kind: "url", updated_at: new Date().toISOString() });
    if (p?.on != null) await put("bw.on", p.on ? "1" : "0");
    for (const k of ["basic", "premium"]) { const v = num(p?.[`heels_${k}`]); if (v > 0) await put(`bw.heels.${k}`, String(v)); }
    if (p?.bw_to != null) { const list = listOf(String(p.bw_to)); if (!list.length) return json({ ok: false, error: "Podaj poprawny adres e-mail." }, 400); await db.from("app_config").upsert({ key: "bw_to", value: list.join(", ") }); }
    return json({ ok: true, on: await bwOn() });
  }
  if (action === "bw.check") {
    const { data: o } = await db.from("bookings").select("id, promo, promo_data").eq("id", String(p?.id ?? "")).maybeSingle();
    if (!o || o.promo !== BW) return json({ ok: false, error: "not found" }, 404);
    const d = { ...(o.promo_data || {}) };
    let hit = false;
    d.gifts = (d.gifts || []).map((g: any) => {
      if (g.id !== p.gift) return g;
      hit = true;
      return p.done ? { ...g, done: true, done_at: new Date().toISOString(), done_by: me.name || me.login } : { ...g, done: false, done_at: null, done_by: null };
    });
    if (!hit) return json({ ok: false, error: "not found" }, 404);
    const { data, error } = await db.from("bookings").update({ promo_data: d }).eq("id", o.id).select("*").single();
    return error ? json({ ok: false, error: error.message }, 500) : json({ ok: true, row: data });
  }
  return json({ ok: false, error: "unknown action" }, 400);
}

/** the order of a holiday voucher is cancelled / deleted → its code stops working (removed if never used) */
async function dropGiftCode(id: string, remove: boolean) {
  const { data: o } = await db.from("bookings").select("voucher_code, voucher_campaign, promo_data").eq("id", id).maybeSingle();
  // Black Week Race Taxi: the free second voucher goes with its order
  // Black Week: the free second Race Taxi voucher and the gift voucher go with their order
  for (const bwCode of [o?.promo_data?.taxi_code, o?.promo_data?.voucher?.code].filter(Boolean)) {
    if (remove) await db.from("discount_codes").delete().eq("code", bwCode).is("used_at", null);
    await db.from("discount_codes").update({ active: false }).eq("code", bwCode);
  }
  if (!o?.voucher_campaign || !o.voucher_code) return;
  if (remove) await db.from("discount_codes").delete().eq("code", o.voucher_code).is("used_at", null);
  await db.from("discount_codes").update({ active: false }).eq("code", o.voucher_code);
}

/* PUBLIC: how the holiday page behaves (test = no payment) and what the printed voucher costs */
async function giftInfo() { return json({ ok: true, mode: await giftMode(), on: await swOn(), inpost_net: await giftFee() }); }

/* ADMIN: Vouchery świąteczne — list with the code state, shipping and offline redemption */
async function giftsAdmin(action: string, p: any, me: Admin): Promise<Response> {
  if (action === "gifts.list") {
    const { data: rows, error } = await db.from("bookings").select("*").eq("voucher_campaign", String(p?.campaign || GIFT_CAMPAIGN)).order("created_at", { ascending: false }).limit(1000);
    if (error) return json({ ok: false, error: error.message }, 500);
    const codes = (rows ?? []).map((r: any) => r.voucher_code).filter(Boolean);
    const { data: dc } = codes.length ? await db.from("discount_codes").select("id, code, active, value, valid_to, used_at, used_booking, used_email, used_note, reserved_until").in("code", codes) : { data: [] as any[] };
    const usedIds = (dc ?? []).map((c: any) => c.used_booking).filter(Boolean);
    const { data: ub } = usedIds.length ? await db.from("bookings").select("id, number, term_label, full_name").in("id", usedIds) : { data: [] as any[] };
    const byCode = new Map((dc ?? []).map((c: any) => [c.code, { ...c, used_order: (ub ?? []).find((b: any) => b.id === c.used_booking) ?? null }]));
    return json({ ok: true, mode: await giftMode(), on: await swOn(), inpost_net: await giftFee(), rows: (rows ?? []).map((r: any) => ({ ...r, code_state: byCode.get(r.voucher_code) ?? null })) });
  }
  const id = String(p?.id ?? "");
  const { data: o } = id ? await db.from("bookings").select("*").eq("id", id).maybeSingle() : { data: null };
  if (action === "gifts.mode") {
    if (!can(me, "settings")) return json({ ok: false, error: "forbidden", perm: true }, 403);
    // the campaign switch (pop-up + page + configurator), sent without a mode
    if (p?.on != null && p?.mode == null) {
      await db.from("content").upsert({ key: "sw.on", pl: p.on ? "1" : "0", kind: "url", updated_at: new Date().toISOString() });
      return json({ ok: true, on: !!p.on });
    }
    const v = p?.mode === "live" ? "live" : "test";
    await db.from("app_config").upsert({ key: "gift_mode", value: v });
    if (p?.inpost_net != null && Number.isFinite(Number(p.inpost_net))) await db.from("app_config").upsert({ key: "gift_inpost_net", value: String(Math.max(0, Number(p.inpost_net))) });
    return json({ ok: true, mode: v });
  }
  if (!o || !o.voucher_campaign) return json({ ok: false, error: "not found" }, 404);
  if (action === "gifts.ship") {
    const { data, error } = await db.from("bookings").update({ shipped_at: new Date().toISOString(), shipping_no: str(p.shipping_no, 60) || null }).eq("id", id).select("*").single();
    return error ? json({ ok: false, error: error.message }, 500) : json({ ok: true, row: data });
  }
  if (action === "gifts.unship") {
    const { data, error } = await db.from("bookings").update({ shipped_at: null, shipping_no: null }).eq("id", id).select("*").single();
    return error ? json({ ok: false, error: error.message }, 500) : json({ ok: true, row: data });
  }
  if (action === "gifts.use" || action === "gifts.unuse") {
    if (o.status !== "paid" || !o.voucher_code) return json({ ok: false, error: "Voucher nie jest opłacony." }, 400);
    const { data: c } = await db.from("discount_codes").select("*").eq("code", o.voucher_code).maybeSingle();
    if (!c) return json({ ok: false, error: "Brak kodu vouchera." }, 404);
    if (action === "gifts.use") {
      if (c.used_at) return json({ ok: false, error: "Voucher był już wykorzystany." }, 409);
      const note = `${str(p.note, 200) || "Na miejscu"} · ${me.name || me.login}`;
      if (isCard(o)) {
        // a Gift Card is used up zł by zł; an order being paid with it right now goes first
        const off = round2(Number(p.amount)), has = Number(c.value) || 0;
        if (!(off > 0) || off > has) return json({ ok: false, error: `Na karcie jest ${has} zł brutto — podaj kwotę od 0,01 do ${has}.` }, 400);
        if (c.reserved_until && new Date(c.reserved_until) > new Date()) return json({ ok: false, error: "Karta jest właśnie używana w płatności online — spróbuj za godzinę." }, 409);
        const r = await takeOff(c.id, has, off, c.used_note, `${note}: `);
        return r.ok ? json({ ok: true, left: r.left }) : json({ ok: false, error: "Stan karty zmienił się w międzyczasie — odśwież i spróbuj ponownie." }, 409);
      }
      const { error } = await db.from("discount_codes").update({ used_at: new Date().toISOString(), used_note: note, reserved_booking: null, reserved_email: null, reserved_until: null }).eq("id", c.id).is("used_at", null);
      return error ? json({ ok: false, error: error.message }, 500) : json({ ok: true });
    }
    if (isCard(o)) return json({ ok: false, error: "Kwotę na Gift Card poprawisz w zakładce Kody rabatowe." }, 400);
    if (c.used_booking) return json({ ok: false, error: "Voucher wykorzystano online (zamówienie) — cofnij to zamówienie w Zamówieniach." }, 409);
    const { error } = await db.from("discount_codes").update({ used_at: null, used_note: null }).eq("id", c.id);
    return error ? json({ ok: false, error: error.message }, 500) : json({ ok: true });
  }
  return json({ ok: false, error: "unknown action" }, 400);
}

/* PUBLIC: what a discount code is (the configurator shows it and computes the preview; checkout decides).
   Failed look-ups are counted per IP — 25 misses in 15 minutes and the door closes for a while. */
async function checkDiscount(p: any, req: Request) {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "?";
  const since = new Date(Date.now() - 15 * 60e3).toISOString();
  const { count } = await db.from("discount_attempts").select("id", { count: "exact", head: true }).eq("ip", ip).gte("at", since);
  if ((count ?? 0) >= 25) return json({ ok: false, reason: "throttle", error: REASON.throttle }, 429);
  const miss = async (reason: string) => { await db.from("discount_attempts").insert({ ip }); return json({ ok: false, reason, error: REASON[reason] }); };

  const raw = normCode(p.code);
  if (!raw) return miss("notfound");
  const c = await findCode(raw);
  if (!c) {
    // a gift-voucher code typed into the discount field — say what it is instead of "unknown"
    const { data: v } = await db.from("bookings").select("id").eq("voucher_code", raw).maybeSingle();
    return miss(v ? "voucher" : "notfound");
  }
  const why = stateOf(c, "", true);
  if (why) return json({ ok: false, reason: why, error: REASON[why] });
  if ((c.target as any)?.kind === "heels") return json({ ok: false, reason: "heels", error: REASON.heels });
  const t = await describeTarget(c);
  return json({
    ok: true, eur_pln: await eurRate(),
    code: { code: c.code, kind: c.kind, value_type: c.value_type, value: Number(c.value), target: c.target, valid_to: c.valid_to, label: t.label, url: t.url, gift_card: (c as any).batch === CARD_BATCH },
  });
}

// PUBLIC: order status for the "thank you" page (only by the unguessable uuid)
async function orderStatus(p: any) {
  const id = String(p?.id ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ ok: false, error: "not found" }, 404);
  const { data: o } = await db.from("bookings")
    .select("id, number, kind, status, total, total_gross, currency, amount_pln, discount_code, discount_pln, car_name, product_name, package_name, sessions, persons, term_label, date_from, date_to, payment_url, voucher_code, voucher_for, voucher_campaign, voucher_valid_to, full_name, email, paid_at, created_at, is_test, meta, invoice, promo, promo_data")
    .eq("id", id).maybeSingle();
  if (!o) return json({ ok: false, error: "not found" }, 404);
  const { meta, ...pub } = o as any;
  return json({ ok: true, order: { ...pub, club: meta?.fpl?.ok ? meta.fpl.account : null } });
}

/* ---------------- ADMIN extras ---------------- */
const CONFIG_KEYS = ["contact_to", "firma_to", "voucher_to", "order_to", "contact_from", "eur_pln", "gcal_id"];

// test orders (is_test — the hidden test product) stay out of revenue, paid and pending numbers
async function stats() {
  const since = new Date(); since.setMonth(since.getMonth() - 11); since.setDate(1);
  const [{ data: paid }, { data: pendingRows }, { data: latest }, { data: msgs }, { data: terms }] = await Promise.all([
    db.from("bookings").select("id, kind, amount_pln, total, currency, paid_at, created_at, car_name, product_name, full_name, number, status").eq("status", "paid").eq("is_test", false).gte("created_at", since.toISOString()).order("created_at", { ascending: false }),
    // pending = started at the gateway, not paid yet (count + how much is waiting)
    db.from("bookings").select("id, amount_pln").eq("status", "pending").eq("is_test", false),
    // the dashboard's "latest orders" list shows every status, not only paid ones
    db.from("bookings").select("id, kind, amount_pln, paid_at, created_at, car_name, product_name, full_name, number, status, is_test").order("created_at", { ascending: false }).limit(6),
    db.from("messages").select("id, kind, is_read, created_at").order("created_at", { ascending: false }).limit(500),
    db.from("terms").select("id, date, type, track").gte("date", new Date().toISOString().slice(0, 10)).order("date"),
  ]);
  const months: Record<string, { revenue: number; orders: number }> = {};
  for (let i = 0; i < 12; i++) { const d = new Date(since); d.setMonth(since.getMonth() + i); months[d.toISOString().slice(0, 7)] = { revenue: 0, orders: 0 }; }
  const byKind: Record<string, { revenue: number; orders: number }> = {};
  (paid ?? []).forEach((b: any) => {
    const k = String(b.paid_at || b.created_at).slice(0, 7);
    if (months[k]) { months[k].revenue += b.amount_pln || 0; months[k].orders += 1; }
    byKind[b.kind] ||= { revenue: 0, orders: 0 }; byKind[b.kind].revenue += b.amount_pln || 0; byKind[b.kind].orders += 1;
  });
  return json({
    ok: true,
    months: Object.entries(months).map(([m, v]) => ({ month: m, ...v })),
    byKind, recent: latest ?? [],
    pending: (pendingRows ?? []).length,
    pendingSum: (pendingRows ?? []).reduce((s: number, b: any) => s + (Number(b.amount_pln) || 0), 0),
    paidCount: (paid ?? []).length,
    revenue: (paid ?? []).reduce((s: number, b: any) => s + (b.amount_pln || 0), 0),
    messages: { total: (msgs ?? []).length, unread: (msgs ?? []).filter((m: any) => !m.is_read).length, firma: (msgs ?? []).filter((m: any) => m.kind === "firma").length },
    upcomingTerms: (terms ?? []).length, nextTerm: (terms ?? [])[0] ?? null,
  });
}

async function tpayDetails(id: string) {
  const { data: o } = await db.from("bookings").select("*").eq("id", id).maybeSingle();
  if (!o) return json({ ok: false, error: "not found" }, 404);
  if (!o.tpay_id) return json({ ok: true, order: o, tpay: null });
  try {
    const t = await tpayToken();
    const r = await fetch(`${TPAY_API}/transactions/${o.tpay_id}`, { headers: { Authorization: `Bearer ${t}`, Accept: "application/json" } });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) return json({ ok: true, order: o, tpay: null, tpayError: body?.message || `tpay ${r.status}` });
    return json({ ok: true, order: o, tpay: body });
  } catch (e) { return json({ ok: true, order: o, tpay: null, tpayError: String(e) }); }
}

/* ---------------- server ---------------- */
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { action, payload } = await req.json();

    // ---- PUBLIC ----
    if (action === "booking.create") return await createBooking(payload ?? {});
    if (action === "booking.createIce") return await createIceBooking(payload ?? {});
    if (action === "booking.createProduct") return await createProductBooking(payload ?? {});
    if (action === "booking.createTrip") return await createTripBooking(payload ?? {});
    if (action === "booking.createVoucher") return await createVoucherBooking(payload ?? {});
    if (action === "booking.createGift") return await createGiftBooking(payload ?? {}, req);
    if (action === "booking.createGiftCard") return await createGiftCardBooking(payload ?? {});
    if (action === "booking.createBw") return await createBwBooking(payload ?? {});
    if (action === "gift.info") return await giftInfo();
    if (action === "booking.status") return await orderStatus(payload ?? {});
    if (action === "discount.check") return await checkDiscount(payload ?? {}, req);
    if (action === "nip.lookup") return await nipLookup(payload ?? {});

    // ---- ADMIN ----
    const me = await auth(req);
    if (!me) return json({ ok: false, error: "unauthorized" }, 401);
    const [table, op] = String(action ?? "").split(".");
    if (!allowed(me, String(action ?? ""), table)) return json({ ok: false, error: "forbidden", perm: true }, 403);
    if (action === "me") return json({ ok: true, admin: me });

    // every mutating action leaves a trace (the log itself is read by the owner only)
    const res = await handle(req, me, String(action ?? ""), payload ?? {}, table, op);
    if (MUTATING.test(String(action ?? "")) && res.status < 400) {
      const d = describe(String(action ?? ""), payload ?? {}, table);
      await audit(req, me, String(action ?? ""), d.target, d.details);
    }
    return res;
  } catch (e) {
    return json({ ok: false, error: String(e) }, 500);
  }
});

/* what goes into the log for an action (never passwords / file bodies) */
function describe(action: string, p: any, table: string): { target: string | null; details: unknown } {
  if (action === "content.save") { const keys = (p.items ?? []).map((i: any) => i.key); return { target: keys.slice(0, 5).join(", "), details: { keys: keys.slice(0, 40), count: keys.length } }; }
  if (action === "media.upload") return { target: String(p.path ?? ""), details: null };
  if (action === "config.set") return { target: String(p.key ?? ""), details: { value: String(p.value ?? "").slice(0, 200) } };
  if (action.startsWith("bookings.")) return { target: String(p.number ? `#${p.number}` : p.id ?? ""), details: null };
  if (action.startsWith("discounts.")) {
    const n = (p.codes ?? p.ids ?? []).length || Number(p.count) || (p.id ? 1 : 0);
    return { target: `${p.settings?.batch || p.batch || ""}${n ? ` · ${n} kod(ów)` : ""}`.replace(/^ · /, "") || null, details: { settings: p.settings ?? null, patch: p.patch ?? null, codes: (p.codes ?? []).slice(0, 20) } };
  }
  if (action.startsWith("messages.")) return { target: String(p.id ?? ""), details: null };
  if (action.startsWith("bw.")) return { target: action === "bw.check" ? `${p.id ?? ""} · ${p.gift ?? ""}` : "Black Week", details: action === "bw.check" ? { done: !!p.done } : { on: p.on ?? null, heels_basic: p.heels_basic ?? null, heels_premium: p.heels_premium ?? null, bw_to: p.bw_to ?? null } };
  if (action.startsWith("admins.")) return { target: String(p.login ?? p.id ?? ""), details: { role: p.role, perms: p.perms, name: p.name, position: p.position } };
  if (table) {
    if (action.endsWith(".reorder")) return { target: table, details: { ids: (p.ids ?? []).length } };
    return { target: `${table}: ${rowLabel(p)}`, details: { table, id: p.id ?? null, visible: p.visible } };
  }
  return { target: null, details: null };
}

async function handle(req: Request, me: Admin, action: string, payload: any, table: string, op: string): Promise<Response> {
  {

    if (action === "stats") return await stats();

    // the panel's lists: every row of the tables this admin may edit — hidden ones included
    // (the public site reads visible rows only, so a hidden row would otherwise be unreachable)
    if (action === "tables.all") {
      const names = TABLES.filter((t) => can(me, TABLE_PERM[t]));
      const res = await Promise.all(names.map((t) => db.from(t).select("*").order("sort")));
      const tables: Record<string, unknown[]> = {};
      names.forEach((t, i) => { if (!res[i].error) tables[t] = res[i].data ?? []; });
      return json({ ok: true, tables });
    }

    // ---- admins (accounts + permissions) ----
    if (action === "admins.list") {
      const { data } = await db.from("admins").select(ADMIN_SELECT).order("created_at");
      return json({ ok: true, rows: data ?? [], me: me.id, perms: PERM_KEYS });
    }
    if (action === "admins.create" || action === "admins.update") {
      const login = str(payload.login, 60).toLowerCase(), name = str(payload.name, 80), password = String(payload.password ?? ""), position = str(payload.position, 80) || null;
      const role = payload.role === "owner" ? "owner" : "admin";
      const perms: Record<string, boolean> = {};
      PERM_KEYS.forEach((k) => { if (payload.perms?.[k]) perms[k] = true; });
      // an admin may only hand out what it holds itself, and never touch owners
      if (!isOwner(me)) {
        if (role === "owner") return json({ ok: false, error: "Tylko moderator może nadać rolę moderatora" }, 403);
        for (const k of Object.keys(perms)) if (!can(me, k)) return json({ ok: false, error: `Nie możesz nadać uprawnienia „${k}”, którego sam nie masz` }, 403);
      }
      if (action === "admins.create") {
        if (!/^[a-z0-9._-]{3,}$/.test(login)) return json({ ok: false, error: "Login: min. 3 znaki, litery/cyfry/kropka/myślnik" }, 400);
        if (password.length < 8) return json({ ok: false, error: "Hasło: min. 8 znaków" }, 400);
        const { data, error } = await db.rpc("admin_create", { p_login: login, p_name: name || login, p_password: password, p_role: role, p_perms: perms, p_position: position });
        if (error) return json({ ok: false, error: /duplicate|unique/i.test(error.message) ? "Taki login już istnieje" : error.message }, 400);
        return json({ ok: true, row: data });
      }
      const id = String(payload.id ?? "");
      const { data: target } = await db.from("admins").select(ADMIN_SELECT).eq("id", id).maybeSingle();
      if (!target) return json({ ok: false, error: "not found" }, 404);
      if (!isOwner(me) && target.role === "owner") return json({ ok: false, error: "Konta moderatora nie może zmieniać administrator" }, 403);
      if (target.id === me.id && !isOwner(me) && role !== target.role) return json({ ok: false, error: "Nie możesz zmienić własnej roli" }, 403);
      // the last owner can never be demoted
      if (target.role === "owner" && role !== "owner") {
        const { count } = await db.from("admins").select("id", { count: "exact", head: true }).eq("role", "owner");
        if ((count ?? 0) <= 1) return json({ ok: false, error: "Musi zostać co najmniej jeden moderator" }, 400);
      }
      const patch: any = { name: name || target.name, role, perms, position };
      const { data, error } = await db.from("admins").update(patch).eq("id", id).select(ADMIN_SELECT).single();
      if (error) return json({ ok: false, error: error.message }, 500);
      if (password) {
        if (password.length < 8) return json({ ok: false, error: "Hasło: min. 8 znaków" }, 400);
        const { error: pe } = await db.rpc("admin_set_password", { p_id: id, p_password: password });
        if (pe) return json({ ok: false, error: pe.message }, 500);
        if (id !== me.id) await db.from("admin_sessions").delete().eq("admin_id", id);   // new password = old sessions out
      }
      return json({ ok: true, row: data });
    }
    if (action === "admins.delete") {
      const id = String(payload.id ?? "");
      if (id === me.id) return json({ ok: false, error: "Nie możesz usunąć własnego konta" }, 400);
      const { data: target } = await db.from("admins").select(ADMIN_SELECT).eq("id", id).maybeSingle();
      if (!target) return json({ ok: false, error: "not found" }, 404);
      if (!isOwner(me) && target.role === "owner") return json({ ok: false, error: "Konta moderatora nie może usunąć administrator" }, 403);
      if (target.role === "owner") {
        const { count } = await db.from("admins").select("id", { count: "exact", head: true }).eq("role", "owner");
        if ((count ?? 0) <= 1) return json({ ok: false, error: "Musi zostać co najmniej jeden moderator" }, 400);
      }
      const { error } = await db.from("admins").delete().eq("id", id);   // sessions cascade
      return error ? json({ ok: false, error: error.message }, 500) : json({ ok: true });
    }

    // ---- audit log (owner only — gated in allowed()) ----
    if (action === "logs.list") {
      let q = db.from("audit_log").select("*").order("at", { ascending: false }).limit(Math.min(500, Number(payload.limit) || 200));
      if (payload.admin_id) q = q.eq("admin_id", String(payload.admin_id));
      if (payload.before) q = q.lt("at", String(payload.before));
      if (payload.action) q = q.ilike("action", `${String(payload.action)}%`);
      const { data, error } = await q;
      if (error) return json({ ok: false, error: error.message }, 500);
      const { data: admins } = await db.from("admins").select("id, login, name, role, position");
      return json({ ok: true, rows: data ?? [], admins: admins ?? [] });
    }

    // Google Calendar mirror (terms, Laponia seasons, trips)
    if (action === "gcal.status") {
      const raw = await cfg("gcal_status", "");
      let last = null; try { last = raw ? JSON.parse(raw) : null; } catch (_) { /* old value */ }
      return json({ ok: true, configured: await gcalConfigured(), last });
    }
    if (action === "gcal.sync") return json({ ok: true, result: await gcalSync(true) });

    if (action === "config.get") {
      const { data } = await db.from("app_config").select("key, value").in("key", CONFIG_KEYS);
      return json({ ok: true, rows: data ?? [] });
    }
    if (action === "config.set") {
      const key = String(payload?.key ?? ""), value = String(payload?.value ?? "").slice(0, 2000);
      if (!CONFIG_KEYS.includes(key)) return json({ ok: false, error: "bad key" }, 400);
      const prev = key === "gcal_id" ? await cfg("gcal_id", "") : "";
      const { error } = await db.from("app_config").upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: "key" });
      // another calendar: the old event map means nothing there — start clean and push everything
      if (!error && key === "gcal_id" && prev.trim() !== value.trim()) { await db.from("gcal_events").delete().neq("key", ""); gcalLater(); }
      return error ? json({ ok: false, error: error.message }, 500) : json({ ok: true });
    }

    if (action === "bookings.list") {
      const { data, error } = await db.from("bookings").select("*").order("created_at", { ascending: false }).limit(400);
      return error ? json({ ok: false, error: error.message }, 500) : json({ ok: true, rows: data });
    }
    if (action === "bookings.delete") {
      await release(String(payload?.id ?? ""));
      await dropGiftCode(String(payload?.id ?? ""), true);
      const { error } = await db.from("bookings").delete().eq("id", payload?.id ?? "");
      return error ? json({ ok: false, error: error.message }, 500) : json({ ok: true });
    }
    if (action === "bookings.tpay") return await tpayDetails(String(payload?.id ?? ""));
    if (action === "bookings.markPaid") {
      const r = await fulfillOrder(String(payload?.id ?? ""), undefined, "manual");
      return json({ ok: true, already: r.already, row: r.order });
    }
    if (action === "bookings.resendMail") {
      const { data: o } = await db.from("bookings").select("*").eq("id", payload?.id ?? "").maybeSingle();
      if (!o) return json({ ok: false, error: "not found" }, 404);
      if (o.status !== "paid") return json({ ok: false, error: "order not paid" }, 400);
      try { await sendOrderMails(o); await db.from("bookings").update({ mail_sent: true }).eq("id", o.id); return json({ ok: true }); }
      catch (e) { return json({ ok: false, error: String(e) }, 502); }
    }
    if (action === "bookings.fplSync") {
      const { data: o } = await db.from("bookings").select("*").eq("id", payload?.id ?? "").maybeSingle();
      if (!o) return json({ ok: false, error: "not found" }, 404);
      if (o.status !== "paid") return json({ ok: false, error: "order not paid" }, 400);
      const r = await syncToFpl(o, true);
      if (!r) return json({ ok: false, error: "integracja z Performance Lab nie jest skonfigurowana" }, 400);
      return r.ok ? json({ ok: true, fpl: r }) : json({ ok: false, error: r.error }, 502);
    }
    if (action === "bookings.cancel") {
      await release(String(payload?.id ?? ""));
      await dropGiftCode(String(payload?.id ?? ""), false);
      const { error } = await db.from("bookings").update({ status: "cancelled" }).eq("id", payload?.id ?? "");
      return error ? json({ ok: false, error: error.message }, 500) : json({ ok: true });
    }

    if (action.startsWith("discounts.")) return await discountsAdmin(action, payload, me);
    if (action.startsWith("gifts.")) return await giftsAdmin(action, payload, me);
    if (action.startsWith("bw.")) return await bwAdmin(action, payload, me);

    if (action === "messages.list") {
      const { data, error } = await db.from("messages").select("*").order("created_at", { ascending: false }).limit(300);
      return error ? json({ ok: false, error: error.message }, 500) : json({ ok: true, rows: data });
    }
    if (action === "messages.delete") {
      const { error } = await db.from("messages").delete().eq("id", payload?.id ?? "");
      return error ? json({ ok: false, error: error.message }, 500) : json({ ok: true });
    }
    if (action === "messages.read") {
      const { error } = await db.from("messages").update({ is_read: true }).eq("id", payload?.id ?? "");
      return error ? json({ ok: false, error: error.message }, 500) : json({ ok: true });
    }

    if (action === "media.upload") {
      const { path, dataUrl } = payload;
      const mm = String(dataUrl ?? "").match(/^data:([^;]+);base64,(.+)$/);
      if (!mm) return json({ ok: false, error: "bad dataUrl" }, 400);
      const bytes = Uint8Array.from(atob(mm[2]), (c) => c.charCodeAt(0));
      const { error } = await db.storage.from("media").upload(path, bytes, { contentType: mm[1], upsert: true });
      if (error) return json({ ok: false, error: error.message }, 500);
      const { data } = db.storage.from("media").getPublicUrl(path);
      return json({ ok: true, url: data.publicUrl });
    }

    if (action === "content.save") {
      const items = payload.items ?? [];
      const en = await translateBatch(items.map((i: any) => i.pl ?? ""));
      const rows = items.map((i: any, idx: number) => ({
        key: i.key, pl: i.pl, en: (i.kind === "text" || i.kind === "html") ? (en[idx] ?? i.pl) : null,
        kind: i.kind ?? "text", updated_at: new Date().toISOString(),
      }));
      const { error } = await db.from("content").upsert(rows, { onConflict: "key" });
      return error ? json({ ok: false, error: error.message }, 500) : json({ ok: true, rows });
    }

    if (TABLES.includes(table)) {
      if (op === "upsert") {
        let row = { ...payload };
        const sl = SLUG_TABLES[table];
        if (sl && (!row.id || "slug" in row)) {
          row.slug = slugify(row.slug) || null;
          if (!row.slug && sl.required) return json({ ok: false, error: "Wpisz adres podstrony (slug)." }, 400);
          if (row.slug) {
            const { data: same } = await db.from(table).select(`id, ${sl.label}, visible`).eq("slug", row.slug);
            const other = (same ?? []).find((x: any) => String(x.id) !== String(row.id ?? ""));
            if (other) return json({ ok: false, error: `Adres „${row.slug}” jest już zajęty: „${(other as any)[sl.label] ?? ""}”${(other as any).visible === false ? " (ukryty)" : ""}.` }, 409);
          }
        }
        const fields = (PL_FIELDS[table] ?? []).filter((f) => row[f] != null);
        if (fields.length) row = await autoTranslate(row, fields);
        let postShort: string[] = [], bodyChanged = false;
        const rich = RICH[table];
        if (rich) {
          // the panel never sends English texts back — they may be older than what the translator wrote meanwhile
          for (const k of Object.keys(row)) if (k.endsWith("_en")) delete row[k];
          row.updated_at = new Date().toISOString();
          if (table === "posts" && "body_pl" in row) row.reading_min = readingMin(row.body_pl);
          const all = [...rich, "body_pl"];
          const { data: old } = row.id ? await db.from(table).select(all.flatMap((f) => [f, f.replace(/_pl$/, "_en")]).join(", ")).eq("id", row.id).maybeSingle() : { data: null };
          const changed = (f: string) => f in row && String((old as any)?.[f] ?? "") !== String(row[f] ?? "");
          // also texts whose translation never arrived (an earlier save was overtaken, the translator was down)
          const untranslated = (f: string) => f in row && !!String(row[f] ?? "").trim() && !(old as any)?.[f.replace(/_pl$/, "_en")];
          // a changed text shows in Polish until its new translation lands
          all.filter(changed).forEach((f) => { row[f.replace(/_pl$/, "_en")] = null; });
          postShort = rich.filter((f) => changed(f) || untranslated(f));
          bodyChanged = changed("body_pl") || untranslated("body_pl");
        }
        if (table === "popups") {
          // the counters belong to the site, not to the form; and only one pop-up may be on at a time
          delete row.views; delete row.clicks;
          if ("delay_sec" in row) row.delay_sec = Math.min(600, Math.max(0, Math.round(Number(row.delay_sec) || 0)));
          if (row.active === true) {
            const off = await db.from("popups").update({ active: false }).eq("active", true).neq("id", row.id ?? "00000000-0000-0000-0000-000000000000");
            if (off.error) return json({ ok: false, error: off.error.message }, 500);
          }
        }
        let res;
        if (row.id) { const id = row.id; delete row.created_at; res = await db.from(table).update(row).eq("id", id).select().single(); }
        else { delete row.id; res = await db.from(table).insert(row).select().single(); }
        if (res.error && /duplicate key|unique constraint/i.test(res.error.message)) return json({ ok: false, error: "Taki adres podstrony (slug) już istnieje." }, 409);
        if (rich && !res.error) {
          if (postShort.length || bodyChanged) background(translateRich(table, res.data, postShort, bodyChanged));
          if (table === "posts") background(triggerDeploy());
        }
        if (!res.error && GCAL_TABLES.includes(table)) gcalLater();
        return res.error ? json({ ok: false, error: res.error.message }, 500) : json({ ok: true, row: res.data });
      }
      if (op === "delete") {
        const { error } = await db.from(table).delete().eq("id", payload.id);
        if (table === "posts" && !error) background(triggerDeploy());
        if (!error && GCAL_TABLES.includes(table)) gcalLater();
        return error ? json({ ok: false, error: error.message }, 500) : json({ ok: true });
      }
      if (op === "reorder") {
        const ids: string[] = payload.ids ?? [];
        await Promise.all(ids.map((id, i) => db.from(table).update({ sort: i + 1 }).eq("id", id)));
        return json({ ok: true });
      }
    }
    return json({ ok: false, error: "unknown action" }, 400);
  }
}
/* ---------------- ADMIN: discount codes ----------------
   One form serves all three ways of adding codes: typed by hand, a generated series (e.g. 200 × 100 zł)
   and a file import — they share the settings (kind, value, product, dates, series name). */
const CODE_ALPHA = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";   // no I/L/O/0/1 — nobody misreads a printed code
function randomCode(prefix: string, len: number) {
  const b = crypto.getRandomValues(new Uint8Array(len));
  const body = Array.from(b, (x) => CODE_ALPHA[x % CODE_ALPHA.length]).join("").match(/.{1,4}/g)!.join("-");
  return prefix ? `${prefix}-${body}` : body;
}
const isoDay = (v: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? "")) ? String(v) : null);
function codeSettings(s: any): { err: string } | { row: Record<string, unknown> } {
  const kind = s?.kind === "product" ? "product" : "amount";
  // a general code is worth X zł or X % of the whole order; a product code also "full"
  const value_type = kind === "amount" ? (s?.value_type === "percent" ? "percent" : "amount") : (["full", "percent", "amount"].includes(s?.value_type) ? s.value_type : "full");
  const value = round2(Math.max(0, Number(String(s?.value ?? "").replace(",", ".")) || 0));
  if (value_type === "amount" && !(value > 0)) return { err: "Podaj kwotę rabatu w złotych." };
  if (value_type === "percent" && !(value > 0 && value <= 100)) return { err: "Procent rabatu musi być od 1 do 100." };
  let target: Record<string, unknown> | null = null;
  if (kind === "product") {
    const t = s?.target ?? {};
    if (!["track", "ice", "product", "trip"].includes(t.kind)) return { err: "Wybierz, na jaki produkt jest kod." };
    target = { kind: t.kind };
    if (t.kind === "track") Object.assign(target, { car_id: t.car_id || null, sessions: [3, 6, 9].includes(Number(t.sessions)) ? Number(t.sessions) : null });
    if (t.kind === "ice") target.package_id = t.package_id || null;
    if (t.kind === "product") { if (!t.slug) return { err: "Wybierz program." }; Object.assign(target, { slug: String(t.slug), variant: t.variant || null }); }
    if (t.kind === "trip") { if (!t.slug && !t.package_id) return { err: "Wybierz wyprawę." }; Object.assign(target, { slug: t.slug || null, package_id: t.package_id || null }); }
  }
  const valid_from = isoDay(s?.valid_from), valid_to = isoDay(s?.valid_to);
  if (valid_from && valid_to && valid_to < valid_from) return { err: "Data „ważny do” jest wcześniejsza niż „ważny od”." };
  return { row: { kind, value_type, value: value_type === "full" ? 0 : value, target, valid_from, valid_to, note: str(s?.note, 300) || null, batch: str(s?.batch, 80) || null, active: s?.active !== false } };
}
async function existingCodes(codes: string[]) {
  const have = new Set<string>();
  for (let i = 0; i < codes.length; i += 300) {
    const { data } = await db.from("discount_codes").select("code").in("code", codes.slice(i, i + 300));
    (data ?? []).forEach((r: any) => have.add(r.code));
  }
  return have;
}
async function insertCodes(codes: string[], base: Record<string, unknown>, by: string) {
  const out: any[] = [];
  for (let i = 0; i < codes.length; i += 500) {
    const { data, error } = await db.from("discount_codes").insert(codes.slice(i, i + 500).map((code) => ({ ...base, code, created_by: by }))).select("*");
    if (error) return { error: error.message, rows: out };
    out.push(...(data ?? []));
  }
  return { rows: out };
}

async function discountsAdmin(action: string, p: any, me: Admin): Promise<Response> {
  if (action === "discounts.list") {
    const rows: any[] = [];
    for (let from = 0; from < 50000; from += 1000) {   // PostgREST answers 1000 rows at a time
      const { data, error } = await db.from("discount_codes").select("*").order("created_at", { ascending: false }).order("code").range(from, from + 999);
      if (error) return json({ ok: false, error: error.message }, 500);
      rows.push(...(data ?? []));
      if ((data ?? []).length < 1000) break;
    }
    const ids = [...new Set(rows.flatMap((r) => [r.used_booking, r.reserved_booking]).filter(Boolean))];
    const orders: Record<string, unknown> = {};
    for (let i = 0; i < ids.length; i += 300) {
      const { data } = await db.from("bookings").select("id, number, status, full_name, email, amount_pln, discount_pln, car_name, product_name").in("id", ids.slice(i, i + 300));
      (data ?? []).forEach((b: any) => { orders[b.id] = b; });
    }
    return json({ ok: true, rows, orders });
  }

  if (action === "discounts.create" || action === "discounts.generate") {
    const st = codeSettings(p.settings);
    if ("err" in st) return json({ ok: false, error: st.err }, 400);
    const skipped: { code: string; why: string }[] = [];
    let codes: string[] = [];
    if (action === "discounts.create") {
      // typed by hand or read from a file: normalised, checked, duplicates reported (not silently dropped)
      const raw: unknown[] = Array.isArray(p.codes) ? p.codes.slice(0, 5000) : [];
      const seen = new Set<string>();
      for (const r of raw) {
        const c = normCode(r);
        if (!c) continue;
        if (!validCode(c)) { skipped.push({ code: String(r).slice(0, 40), why: "zły format (3–40 znaków: litery, cyfry, myślnik)" }); continue; }
        if (seen.has(c)) { skipped.push({ code: c, why: "powtórzony w pliku / liście" }); continue; }
        seen.add(c); codes.push(c);
      }
      const have = await existingCodes(codes);
      codes = codes.filter((c) => (have.has(c) ? (skipped.push({ code: c, why: "już istnieje" }), false) : true));
    } else {
      const count = Math.min(5000, Math.max(1, parseInt(p.count, 10) || 0));
      const prefix = normCode(p.prefix).slice(0, 12);
      const len = Math.min(16, Math.max(6, parseInt(p.length, 10) || 8));
      const set = new Set<string>();
      for (let round = 0; round < 6 && set.size < count; round++) {
        const fresh: string[] = [];
        while (set.size + fresh.length < count) { const c = randomCode(prefix, len); if (!set.has(c) && !fresh.includes(c)) fresh.push(c); }
        const have = await existingCodes(fresh);
        fresh.filter((c) => !have.has(c)).forEach((c) => set.add(c));
      }
      codes = [...set];
    }
    if (!codes.length) return json({ ok: true, rows: [], skipped });
    const res = await insertCodes(codes, st.row, me.login);
    if (res.error) return json({ ok: false, error: res.error, rows: res.rows, skipped }, 500);
    return json({ ok: true, rows: res.rows, skipped });
  }

  if (action === "discounts.update") {
    const ids: string[] = (Array.isArray(p.ids) ? p.ids : [p.id]).filter(Boolean).slice(0, 50000).map(String);
    const patch: Record<string, unknown> = {};
    if ("active" in (p.patch ?? {})) patch.active = !!p.patch.active;
    if ("valid_from" in (p.patch ?? {})) patch.valid_from = isoDay(p.patch.valid_from);
    if ("valid_to" in (p.patch ?? {})) patch.valid_to = isoDay(p.patch.valid_to);
    if ("note" in (p.patch ?? {})) patch.note = str(p.patch.note, 300) || null;
    if (!ids.length || !Object.keys(patch).length) return json({ ok: false, error: "nothing to change" }, 400);
    const rows: any[] = [];
    for (let i = 0; i < ids.length; i += 300) {
      const { data, error } = await db.from("discount_codes").update(patch).in("id", ids.slice(i, i + 300)).select("*");
      if (error) return json({ ok: false, error: error.message }, 500);
      rows.push(...(data ?? []));
    }
    return json({ ok: true, rows });
  }

  if (action === "discounts.delete") {
    // a spent code is the record of a discount on a paid order, and a reserved one belongs to a payment
    // in progress — neither is deleted (switch it off instead)
    const ids: string[] = (Array.isArray(p.ids) ? p.ids : [p.id]).filter(Boolean).slice(0, 50000).map(String);
    const now = new Date().toISOString();
    let deleted: string[] = [];
    for (let i = 0; i < ids.length; i += 300) {
      const { data, error } = await db.from("discount_codes").delete().in("id", ids.slice(i, i + 300)).is("used_at", null)
        .or(`reserved_until.is.null,reserved_until.lt."${now}"`).select("id");
      if (error) return json({ ok: false, error: error.message }, 500);
      deleted = deleted.concat((data ?? []).map((r: any) => r.id));
    }
    return json({ ok: true, deleted, kept: ids.length - deleted.length });
  }

  if (action === "discounts.release") {
    const { data, error } = await db.from("discount_codes").update({ reserved_booking: null, reserved_email: null, reserved_until: null })
      .eq("id", String(p.id ?? "")).is("used_at", null).select("*").maybeSingle();
    return error ? json({ ok: false, error: error.message }, 500) : json({ ok: true, row: data });
  }
  return json({ ok: false, error: "unknown action" }, 400);
}

// keep unused imports referenced for bundlers
void [listOf, sendMail, shell, table, row, chip, esc, zl, variantsOf];
