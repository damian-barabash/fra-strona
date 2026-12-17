import { createContext, useContext, useEffect, useMemo, useState, useCallback, useRef } from "react";
import { supabase } from "./supabase";
import { DEFAULTS } from "./defaults";
import { authLogin, authVerify, adminCall } from "./api";
import { track, chain, isMutation, hasUnsaved } from "./sync";
import { popupState } from "./popup";
import { bootData, siteData, fetchSiteData } from "./siteData";

const Ctx = createContext(null);
export const useStore = () => useContext(Ctx);

const LS_LANG = "fra_lang";
const LS_TOKEN = "fra_admin_token";

const bySort = (a, b) => (a.sort ?? 0) - (b.sort ?? 0);
// blog cards: everything but the article body
const POST_CARD = "id,slug,title_pl,title_en,tag_pl,tag_en,excerpt_pl,excerpt_en,cover,cover_alt,author,published_at,reading_min,visible,sort,created_at,updated_at";
const isoToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
// the site shows visible rows only; the lists themselves also hold the hidden ones once an admin is in
const contentMap = (rows) => { const m = {}; (rows || []).forEach((r) => { m[r.key] = { pl: r.pl, en: r.en, kind: r.kind }; }); return m; };
const useVisible = (list) => useMemo(() => (list.some((x) => x.visible === false) ? list.filter((x) => x.visible !== false) : list), [list]);

const ACTION_LABEL = (a) => ({
  "config.set": "Ustawienia", "media.upload": "Wysyłka pliku", "admins.create": "Nowe konto", "admins.update": "Konto administratora",
  "admins.delete": "Usunięcie konta", "bookings.markPaid": "Oznaczenie jako opłacone", "bookings.resendMail": "Ponowna wysyłka e-maili",
  "bookings.cancel": "Anulowanie zamówienia", "bookings.delete": "Usunięcie zamówienia", "messages.delete": "Usunięcie wiadomości",
  "discounts.create": "Nowe kody rabatowe", "discounts.generate": "Seria kodów rabatowych", "discounts.update": "Kody rabatowe",
  "discounts.delete": "Usunięcie kodów rabatowych", "discounts.release": "Zwolnienie kodu",
}[a] || a);

export function StoreProvider({ children }) {
  // the start-up request (lib/siteData) has usually arrived before React starts — then the very first
  // render already has the data (same as the prerendered page underneath: nothing jumps)
  const [boot] = useState(bootData);
  const b = (k) => boot?.[k] || [];
  const [lang, setLang] = useState(() => localStorage.getItem(LS_LANG) || "pl");
  const [content, setContent] = useState(() => contentMap(boot?.content)); // key -> {pl,en,kind}
  const [allCarsRaw, setCars] = useState(() => b("cars"));   // every car (sport + race) — the admin edits this list
  const [instructorsRaw, setInstructors] = useState(() => b("instructors"));
  const [eventsRaw, setEvents] = useState(() => b("events"));
  const [programsRaw, setPrograms] = useState(() => b("programs"));
  const [bannersRaw, setBanners] = useState(() => b("banners"));
  const [tracksRaw, setTracks] = useState(() => b("tracks"));
  const [termsRaw, setTerms] = useState(() => b("terms")); // available booking dates
  const [mediaListRaw, setMediaList] = useState(() => b("media")); // press / "Media o nas"
  const [productsRaw, setProducts] = useState(() => b("products")); // offer: STAGE 1-3, S&S, SIM, Heels…
  const [icePackagesRaw, setIcePackages] = useState(() => b("ice_packages")); // Laponia packages (price + days)
  const [iceWindowsRaw, setIceWindows] = useState(() => b("ice_windows"));   // Laponia date windows
  const [tripPackagesRaw, setTripPackages] = useState(() => b("trip_packages"));     // trip packages (Monaco…)
  const [tripAttractionsRaw, setTripAttractions] = useState(() => b("trip_attractions")); // "W programie" of a trip
  const [tripPointsRaw, setTripPoints] = useState(() => b("trip_points"));           // pins on the trip map (route)
  const [postsRaw, setPosts] = useState(() => b("posts"));                     // blog (public load: cards only, the article body comes with its page)
  const [popupsRaw, setPopups] = useState(() => b("popups").slice(0, 1));      // advertising pop-ups (public load: the active one only)
  const [ready, setReady] = useState(() => !!boot);
  const setters = { popups: setPopups, posts: setPosts, cars: setCars, instructors: setInstructors, events: setEvents, programs: setPrograms, banners: setBanners, tracks: setTracks, media: setMediaList, terms: setTerms, products: setProducts, ice_packages: setIcePackages, ice_windows: setIceWindows, trip_packages: setTripPackages, trip_attractions: setTripAttractions, trip_points: setTripPoints };

  // admin
  const [token, setToken] = useState(() => localStorage.getItem(LS_TOKEN) || "");
  const [admin, setAdmin] = useState(null);
  const [cmsMode, setCmsMode] = useState(false);

  useEffect(() => { localStorage.setItem(LS_LANG, lang); document.documentElement.lang = lang; }, [lang]);

  // initial data load: the one start-up request (lib/siteData); the 17 separate queries below are only
  // the fallback when it fails (e.g. the SQL function is missing)
  const loadTables = async () => {
    const [c, cr, ins, ev, pr, bn, tr, md, tm, pd, ip, iw, tp, ta, tpt, po, pu] = await Promise.all([
      supabase.from("content").select("*"),
      supabase.from("cars").select("*").eq("visible", true).order("sort"),
      supabase.from("instructors").select("*").eq("visible", true).order("sort"),
      supabase.from("events").select("*").eq("visible", true).order("sort"),
      supabase.from("programs").select("*").eq("visible", true).order("sort"),
      supabase.from("banners").select("*").eq("visible", true).order("sort"),
      supabase.from("tracks").select("*").eq("visible", true).order("sort"),
      supabase.from("media").select("*").eq("visible", true).order("sort"),
      supabase.from("terms").select("*").eq("visible", true).order("sort"),
      supabase.from("products").select("*").eq("visible", true).order("sort"),
      supabase.from("ice_packages").select("*").eq("visible", true).order("sort"),
      supabase.from("ice_windows").select("*").eq("visible", true).order("sort"),
      supabase.from("trip_packages").select("*").eq("visible", true).order("sort"),
      supabase.from("trip_attractions").select("*").eq("visible", true).order("sort"),
      supabase.from("trip_points").select("*").eq("visible", true).order("sort"),
      supabase.from("posts").select(POST_CARD).eq("visible", true).order("published_at", { ascending: false }),
      supabase.from("popups").select("*").eq("active", true).limit(1).then((r) => r, () => ({ data: null })),
    ]);
    return { content: c.data, cars: cr.data, instructors: ins.data, events: ev.data, programs: pr.data, banners: bn.data, tracks: tr.data, media: md.data,
      terms: tm.data, products: pd.data, ice_packages: ip.data, ice_windows: iw.data, trip_packages: tp.data, trip_attractions: ta.data, trip_points: tpt.data, posts: po.data, popups: pu.data };
  };
  const apply = (d) => {
    const g = (k) => d[k] || [];
    setContent(contentMap(d.content));
    setCars(g("cars"));
    setInstructors(g("instructors"));
    setEvents(g("events"));
    setPrograms(g("programs"));
    setBanners(g("banners"));
    setTracks(g("tracks"));
    setMediaList(g("media"));
    setTerms(g("terms"));
    setProducts(g("products"));
    setIcePackages(g("ice_packages"));
    setIceWindows(g("ice_windows"));
    setTripPackages(g("trip_packages"));
    setTripAttractions(g("trip_attractions"));
    setTripPoints(g("trip_points"));
    // an article opened meanwhile may already have brought its full row — keep the fuller one
    // …and once the panel's list is in (drafts, scheduled posts), a late public answer must not replace it
    setPosts((cur) => (adminRows.current ? cur : g("posts").map((r) => cur.find((x) => x.id === r.id && x.body_pl != null) || r)));
    setPopups((cur) => (adminPopups.current ? cur : g("popups").slice(0, 1)));
    setReady(true);
  };
  const load = useCallback(async (fresh = false) => {
    const d = (fresh ? await fetchSiteData() : await siteData) || await loadTables();
    apply(d);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // with the start-up data already in the first render there is nothing to load
  useEffect(() => { if (!boot) load(); }, [load]); // eslint-disable-line react-hooks/exhaustive-deps

  // The public load above only brings visible rows. The panel needs the hidden ones as well — otherwise
  // a hidden product vanishes from its list while still holding its slug. Rows still being saved stay.
  const adminRows = useRef(false);
  const adminPopups = useRef(false);
  const loadAdmin = useCallback(async (tok) => {
    const r = await adminCall(tok, "tables.all").catch(() => null);
    if (!r?.ok || !r.tables) return;
    adminRows.current = !!r.tables.posts;
    adminPopups.current = !!r.tables.popups;
    Object.entries(r.tables).forEach(([table, rows]) => setters[table]?.((list) => {
      const pending = list.filter((x) => x._pending);
      const keep = new Set(pending.map((x) => x.id));
      return [...rows.filter((x) => !keep.has(x.id)), ...pending].sort(bySort);
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // verify existing admin token
  useEffect(() => {
    if (!token) return;
    authVerify(token).then((r) => {
      if (r.ok) setAdmin(r.admin);
      else { setToken(""); localStorage.removeItem(LS_TOKEN); }
    });
  }, [token]);

  useEffect(() => { if (admin && ready) loadAdmin(token); /* eslint-disable-next-line */ }, [admin?.id, ready]);

  // ---- content getters ----
  const raw = useCallback((key) => content[key] || DEFAULTS[key] || { pl: "", en: "", kind: "text" }, [content]);
  const t = useCallback((key) => {
    const r = raw(key);
    if (lang === "en") return r.en || r.pl || "";
    return r.pl || "";
  }, [raw, lang]);
  // media resolves to pl (source of truth), en unused
  const media = useCallback((key) => raw(key).pl || "", [raw]);

  // pick localized field of an entity row: field base like "description" -> description_en/_pl
  const L = useCallback((row, base) => {
    if (!row) return "";
    if (lang === "en") return row[`${base}_en`] || row[`${base}_pl`] || "";
    return row[`${base}_pl`] || "";
  }, [lang]);

  // ---- admin actions ----
  const login = async (l, p) => {
    const r = await authLogin(l, p);
    if (r.ok) { setToken(r.token); setAdmin(r.admin); localStorage.setItem(LS_TOKEN, r.token); }
    return r;
  };
  const logout = () => {
    if (hasUnsaved() && !confirm("Nie wszystkie zmiany zostały jeszcze zapisane na serwerze. Wylogować mimo to? Te zmiany mogą nie zostać zastosowane.")) return;
    adminRows.current = false; adminPopups.current = false;
    setToken(""); setAdmin(null); setCmsMode(false); localStorage.removeItem(LS_TOKEN); load(true); };

  // optimistic content edit
  const setContentLocal = (key, pl, kind) =>
    setContent((c) => ({ ...c, [key]: { ...(c[key] || raw(key)), pl, kind: kind || raw(key).kind } }));

  // optimistic: the text/photo changes on screen at once, the save (+ server-side EN translation) runs
  // in the background; a failure restores the previous value and shows up in the sync indicator
  const saveContent = (key, pl, kind) => {
    const before = content[key];
    const k = kind || raw(key).kind;
    setContentLocal(key, pl, kind);
    return chain(`content:${key}`, () => track(`Treść: ${key}`, async () => {
      const r = await adminCall(token, "content.save", { items: [{ key, pl, kind: k }] });
      if (r.ok && r.rows?.[0]) setContent((c) => ({ ...c, [key]: { pl: r.rows[0].pl, en: r.rows[0].en, kind: r.rows[0].kind } }));
      return r;
    }, () => setContent((c) => { const n = { ...c }; if (before) n[key] = before; else delete n[key]; return n; })));
  };

  // configurators, price board and the home slider only ever see the sport cars; the race cars
  // (Mini Cup, GT3 Cup, Super Trofeo) are shown for reading on the Flota tab and their own pages
  const allCars = useVisible(allCarsRaw), instructors = useVisible(instructorsRaw), events = useVisible(eventsRaw), programs = useVisible(programsRaw),
    banners = useVisible(bannersRaw), tracks = useVisible(tracksRaw), terms = useVisible(termsRaw), mediaList = useVisible(mediaListRaw),
    products = useVisible(productsRaw), icePackages = useVisible(icePackagesRaw), iceWindows = useVisible(iceWindowsRaw),
    tripPackages = useVisible(tripPackagesRaw), tripAttractions = useVisible(tripAttractionsRaw), tripPoints = useVisible(tripPointsRaw);
  // the blog shows published posts, newest first (a future date = scheduled, an unchecked box = draft)
  const posts = useMemo(() => {
    const today = isoToday();
    return postsRaw.filter((p) => p.visible !== false && String(p.published_at || "") <= today)
      .sort((a, b) => String(b.published_at).localeCompare(String(a.published_at)) || String(b.created_at || "").localeCompare(String(a.created_at || "")));
  }, [postsRaw]);
  // the pop-up the site shows: the one switched on, inside its campaign dates
  const popup = useMemo(() => popupsRaw.find((p) => popupState(p) === "on" && !p._pending) || null, [popupsRaw]);
  // the article page asks for the whole post (body included) once and keeps it here
  const loadPost = useCallback(async (slug) => {
    const { data } = await supabase.from("posts").select("*").eq("slug", slug).limit(1).then((r) => r, () => ({ data: null }));
    const row = data?.[0] || null;
    if (row) setPosts((list) => (list.some((x) => x.id === row.id) ? list.map((x) => (x.id === row.id && !x._pending ? row : x)) : [...list, row]));
    return row;
  }, []);
  // a test product (is_test) is never in the public lists — only its exact, long address brings it in
  const [testProducts, setTestProducts] = useState([]);
  const loadTestProduct = useCallback(async (slug) => {
    if (!slug || slug.length < 32) return null;
    const { data } = await supabase.rpc("test_product", { p_slug: slug }).then((r) => r, () => ({ data: null }));
    if (data) setTestProducts((list) => (list.some((x) => x.id === data.id) ? list : [...list, data]));
    return data || null;
  }, []);
  const cars = allCars.filter((c) => (c.category || "sport") === "sport");
  const raceCars = allCars.filter((c) => c.category === "race");

  // the panel edits the full lists (hidden rows included)
  const getters = { popups: popupsRaw, posts: postsRaw, cars: allCarsRaw, instructors: instructorsRaw, events: eventsRaw, programs: programsRaw, banners: bannersRaw, tracks: tracksRaw, media: mediaListRaw, terms: termsRaw, products: productsRaw, ice_packages: icePackagesRaw, ice_windows: iceWindowsRaw, trip_packages: tripPackagesRaw, trip_attractions: tripAttractionsRaw, trip_points: tripPointsRaw };

  // public checkout: the edge function creates the pending booking + the Tpay transaction and
  // answers with payment_url; the browser only ever sends ids (prices are computed server-side)
  const checkout = (action) => (payload) =>
    adminCall(token, action, { ...payload, return_origin: window.location.origin, lang });
  const createBooking = checkout("booking.create");
  const createIceBooking = checkout("booking.createIce");
  const createTripBooking = checkout("booking.createTrip");
  const createProductBooking = checkout("booking.createProduct");
  const createVoucherBooking = checkout("booking.createVoucher");
  const createGiftBooking = checkout("booking.createGift");   // /swieta-2026 holiday voucher
  const createGiftCardBooking = checkout("booking.createGiftCard");   // /gift-card
  const createBwBooking = checkout("booking.createBw");       // /black-week (Black Friday Weeks)
  const orderStatus = (id) => adminCall("", "booking.status", { id });

  /* ---- optimistic collection edits ----
     The list changes immediately; the request runs in the background (per-record queue, so two quick
     edits of one row can't overtake each other). A new row gets a temporary id until the server
     answers — editing, deleting or reordering it meanwhile waits for the real id. On failure the
     change is rolled back and listed in the sync indicator with a retry. */
  const TABLE_LABEL = { popups: "Pop-up", posts: "Wpis na blogu", cars: "Samochód", instructors: "Instruktor", events: "Wydarzenie", programs: "Kafelek", banners: "Baner", tracks: "Tor", media: "Media o nas", terms: "Termin", products: "Produkt", ice_packages: "Laponia — pakiet", ice_windows: "Laponia — termin", trip_packages: "Wyprawa — pakiet", trip_attractions: "Wyprawa — atrakcja", trip_points: "Wyprawa — punkt" };
  const labelOf = (table, row) => `${TABLE_LABEL[table] || table}: ${row?.name || row?.title_pl || row?.label_pl || row?.label || row?.date || row?.id || "nowy"}`;
  const isTmp = (id) => typeof id === "string" && id.startsWith("tmp-");
  const created = useRef(new Map()); // tmp id → Promise<real id | null>
  const realId = async (id) => (isTmp(id) ? await (created.current.get(id) || Promise.resolve(null)) : id);
  const clean = (row) => { const { _pending, _rev, ...rest } = row; return rest; };

  const rev = useRef(0);
  const upsertEntity = (table, row) => {
    const set = setters[table];
    const tmp = row.id ? null : `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const localId = row.id || tmp;
    const myRev = ++rev.current;
    // what to restore on failure: the last server version (an unsaved new row simply disappears)
    const prev = row.id && !isTmp(row.id) ? getters[table]?.find((x) => x.id === row.id) : null;
    const prevSaved = prev && !prev._pending ? prev : prev ? clean(prev) : null;
    const wasOn = table === "popups" ? (getters.popups || []).filter((x) => x.active && x.id !== localId).map((x) => x.id) : [];
    set((list) => {
      const optimistic = { ...row, id: localId, _pending: true, _rev: myRev };
      let next = list.some((x) => x.id === localId) ? list.map((x) => (x.id === localId ? optimistic : x)) : [...list, optimistic];
      // only one pop-up can be on: switching one on switches the others off (the server does the same)
      if (table === "popups" && row.active) next = next.map((x) => (x.id !== localId && x.active ? { ...x, active: false } : x));
      return next.sort(bySort);
    });
    let serverId = isTmp(localId) ? null : localId;
    const mine = (x) => x.id === localId || (serverId != null && x.id === serverId);
    const op = chain(`${table}:${localId}`, () => track(labelOf(table, row), async () => {
      // a brand-new row goes without id; an edit of a still-unsaved new row waits for its real id
      const id = tmp ? null : await realId(localId);
      if (!tmp && id === null) return { ok: false, error: "nie utworzono rekordu" };
      serverId = id;
      const payload = clean(tmp ? row : { ...row, id });
      if (tmp) delete payload.id;
      const r = await adminCall(token, `${table}.upsert`, payload);
      if (r.ok && r.row) {
        serverId = r.row.id;
        // a newer local edit of the same row wins on screen — only the real id is taken over
        set((list) => list.map((x) => (mine(x) ? (x._rev === myRev ? r.row : { ...x, id: r.row.id }) : x)).sort(bySort));
      }
      return r;
    }, () => set((list) => {
      const cur = list.find(mine);
      if (cur && cur._rev !== myRev) return list;                       // a newer edit is on screen — keep it
      if (table === "popups" && row.active) list = list.map((x) => (wasOn.includes(x.id) ? { ...x, active: true } : x));
      return (prevSaved ? list.map((x) => (mine(x) ? prevSaved : x)) : list.filter((x) => !mine(x))).sort(bySort);
    })));
    if (tmp) created.current.set(tmp, op.then((r) => (r.ok && r.row ? r.row.id : null)));
    return op;
  };
  const deleteEntity = (table, id) => {
    const set = setters[table];
    const prev = getters[table]?.find((x) => x.id === id);
    set((list) => list.filter((x) => x.id !== id));
    return chain(`${table}:${id}`, () => track(`Usunięcie — ${labelOf(table, prev)}`, async () => {
      const rid = await realId(id);
      if (rid === null) return { ok: true }; // the row never reached the server — nothing to delete
      return adminCall(token, `${table}.delete`, { id: rid });
    }, () => prev && set((list) => [...list, prev].sort(bySort))));
  };
  const reorderEntity = (table, ids) => {
    const set = setters[table];
    const before = getters[table] || [];
    set((list) => ids.map((id, i) => ({ ...list.find((x) => x.id === id), sort: i + 1 })));
    return chain(`${table}:order`, () => track(`Kolejność — ${TABLE_LABEL[table] || table}`, async () => {
      const real = (await Promise.all(ids.map(realId))).filter((x) => x !== null);
      return adminCall(token, `${table}.reorder`, { ids: real });
    }, () => set(() => before)));
  };

  // every other admin action that changes data (settings, uploads, accounts, orders) is tracked too
  // `quiet`: an optional side job (the phone-size copies of an uploaded photo) — not shown in the indicator
  const call = (action, payload, { quiet = false } = {}) =>
    isMutation(action) && !quiet ? track(ACTION_LABEL(action), () => adminCall(token, action, payload)) : adminCall(token, action, payload);

  const value = {
    lang, setLang, ready,
    content, cars, allCars, raceCars, instructors, events, programs, banners, tracks, terms, mediaList, products, testProducts, loadTestProduct, icePackages, iceWindows, tripPackages, tripAttractions, tripPoints, posts, loadPost, popup,
    raw, t, media, L, reload: async () => { await load(true); if (admin) await loadAdmin(token); },
    token, admin, isAdmin: !!admin,
    // permissions: the owner (moderator) can do everything, an admin only what its perms allow
    isOwner: admin?.role === "owner",
    can: (perm) => admin?.role === "owner" || !!admin?.perms?.[perm],
    cmsMode, setCmsMode: (v) => setCmsMode((cur) => { const next = typeof v === "function" ? v(cur) : v; return next && !(admin?.role === "owner" || admin?.perms?.content) ? false : next; }),
    login, logout,
    setContentLocal, saveContent,
    upsertEntity, deleteEntity, reorderEntity, getters, createBooking, createIceBooking, createTripBooking, createProductBooking, createVoucherBooking, createGiftBooking, createGiftCardBooking, createBwBooking, orderStatus,
    adminCall: call,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/* a product by its address: the public ones from the start-up data, a test one (is_test) fetched by its
   exact long slug. waiting = a test product may still be on its way (don't redirect yet). */
export function useProductBySlug(slug) {
  const { products, testProducts, loadTestProduct, ready } = useStore();
  const p = products.find((x) => x.slug === slug) || testProducts.find((x) => x.slug === slug) || null;
  const [tried, setTried] = useState("");
  const maybeTest = !p && String(slug || "").length >= 32;
  useEffect(() => {
    if (maybeTest && ready && tried !== slug) loadTestProduct(slug).finally(() => setTried(slug));
  }, [slug, ready, maybeTest]); // eslint-disable-line react-hooks/exhaustive-deps
  return { p, waiting: maybeTest && tried !== slug };
}
