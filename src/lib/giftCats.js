import { useMemo } from "react";
import { useStore } from "./store";
import { carPrice } from "./flota";
import { HEELS_PACKAGES, heelsPrice } from "./blackweek";

/* What can be given as a holiday voucher (/swieta-2026): the product grid on the landing and the first
   step of the configurator use the same list, so a product picked on the landing (?prezent=<id>) opens
   the configurator with that very product. The server prices everything again (admin-api giftItem). */

const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" });
export const parseVariants = (txt) => String(txt || "").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("## "))
  .map((l) => l.match(/^(.+?)\s*[—–-]\s*(\d[\d\s]*)\s*zł\s*(?:netto)?\s*[·•]?\s*(.*)$/i)).filter(Boolean)
  .map((m) => ({ name: m[1].trim(), price: parseInt(m[2].replace(/\s/g, ""), 10), desc: m[3] || "" }));
const lines = (txt) => String(txt || "").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("## "));

/* photo of the training tile: a Porsche from the fleet gallery (the studio-like rear shot was replaced) */
const TRACK_PHOTO = "https://lreikmsgebcyaddshpax.supabase.co/storage/v1/object/public/media/photos/fra-2026-10/6B5A4436_w2000.webp";
export const HEELS_SLUG = "heels-on-the-track";
/* trips: a landscape picture for the tile instead of the portrait hero (Monaco: the Grand Prix, cropped below its logo) */
const TRIP_PHOTO = { monaco: "/assets/swieta/monaco-card.webp" };

/* short, readable key for links: /swieta-2026?prezent=<key> opens the product card,
   /swieta-2026/voucher?prezent=<key> the configurator with it picked (old ids like "p:race-taxi" still work) */
const KEY = { track: "szkolenie", heels: "heels", ice: "laponia" };
export const giftKey = (c) => (c ? KEY[c.id] || c.slug || c.id : "");
export const findGift = (cats, key) => {
  const k = String(key || "").trim().toLowerCase();
  return k ? cats.find((c) => c.id === k || giftKey(c) === k || c.slug === k) || null : null;
};

/* campaign poster (9:16) shown next to the configurator; a gift without one (Monaco, new products) simply has no poster */
const POSTERS = ["szkolenie", "heels", "laponia", "driver2racer", "race-taxi"];
export const giftPoster = (c) => (POSTERS.includes(giftKey(c)) ? `/assets/swieta/karta-${giftKey(c)}.webp` : "");

/* the product's own logo, shown under the voucher: from the CMS (products.logo), Driver2Racer from its page */
const LOGO = { driver2racer: "/assets/d2r/logo-red.webp" };
export const giftLogo = (c) => c?.logo || LOGO[giftKey(c)] || "";

export function useGiftCats() {
  const { cars, raw, products, icePackages, iceWindows, tripPackages, lang, t } = useStore();
  const en = lang === "en";
  return useMemo(() => {
    const L = (p, k) => (p ? (en && p[`${k}_en`]) || p[`${k}_pl`] || "" : "");
    const out = [];
    const minCar = cars.map((c) => carPrice(c, 3, "lodz")).filter(Boolean);
    if (cars.length) out.push({
      id: "track", kind: "track", title: en ? "SPORT DRIVING TRAINING" : "SZKOLENIE JAZDY SPORTOWEJ",
      sub: cars.slice(0, 4).map((c) => c.name.split(" ").slice(0, 2).join(" ")).join(" · "),
      photo: TRACK_PHOTO, pos: "50% 60%", from: minCar.length ? Math.min(...minCar) : 0, cur: "PLN", color: "#e30613",
      desc: t("card.desc"),
      points: en ? ["Car from our fleet or your own car", "3, 6 or 9 sessions with a 1:1 instructor", "Sport circuits (Łódź) or race circuits (Poznań)", "Open voucher or a fixed date"]
        : ["Auto z naszej floty albo własne", "3, 6 lub 9 sesji z instruktorem 1:1", "Tory sportowe (Łódź) albo wyścigowe (Poznań)", "Voucher otwarty albo konkretny termin"],
    });
    const heels = products.find((p) => p.slug === HEELS_SLUG);
    const hp = HEELS_PACKAGES.map((p) => ({ ...p, price: heelsPrice(raw, p) }));
    out.push({
      id: "heels", kind: "heels", title: "HEELS ON THE TRACK", sub: hp.map((p) => p.name).join(" · "),
      photo: heels?.photo || "/assets/produkty/heels-hero.webp", from: Math.min(...hp.map((p) => p.price)), cur: "PLN", color: "#ab153a",
      desc: L(heels, "excerpt") || (en ? "Sport driving training for women only — 1:1 instructor, track sessions and race taxi with a racing driver."
        : "Szkolenie jazdy sportowej tylko dla kobiet — instruktor 1:1, sesje na torze i race taxi z kierowcą wyścigowym."),
      logo: heels?.logo, packages: hp, points: hp[1]?.items || [],
    });
    const ice = products.find((p) => p.theme === "ice");
    const icePk = icePackages.filter((p) => p.visible !== false);
    if (ice && icePk.length && iceWindows.length) out.push({
      id: "ice", kind: "ice", title: en ? "ICE DRIVING — LAPLAND" : "ICE DRIVING — LAPONIA", sub: icePk.map((p) => p.name_pl).join(" · "),
      logo: ice.logo, photo: ice.photo, from: Math.min(...icePk.map((p) => p.price)), cur: icePk[0].currency || "EUR", color: "#2f9fe0",
      desc: L(ice, "excerpt"), points: lines(L(ice, "includes")).slice(0, 5),
    });
    products.filter((p) => p.buy_direct && !p.is_test && p.theme !== "wyprawa" && p.visible !== false).forEach((p) => {
      const v = parseVariants(p.packages_pl);
      out.push({
        id: `p:${p.slug}`, kind: "product", slug: p.slug, title: p.title_pl, sub: v.length ? v.map((x) => x.name).join(" · ") : L(p, "tag"),
        photo: p.photo, from: v.length ? Math.min(...v.map((x) => x.price)) : Number(p.price) || 0, cur: p.currency || "PLN", color: p.color || "#e30613",
        logo: p.logo, variants: v, price: Number(p.price) || 0, desc: L(p, "excerpt"), points: lines(L(p, "includes")).slice(0, 5),
      });
    });
    products.filter((p) => p.theme === "wyprawa" && p.buy_direct && p.visible !== false && p.trip_status !== "past" && (!p.date_from || String(p.date_from) >= today())).forEach((p) => {
      const pk = tripPackages.filter((x) => x.product_slug === p.slug && x.visible !== false);
      if (pk.length) out.push({
        id: `t:${p.slug}`, kind: "trip", slug: p.slug, title: p.title_pl, sub: pk.map((x) => x.name_pl).join(" · "),
        photo: TRIP_PHOTO[p.slug] || p.photos?.[0] || p.photo, from: Math.min(...pk.map((x) => x.price)), cur: pk[0].currency || "EUR",
        color: p.color || "#d8ae4f", logo: p.logo, packages: pk, desc: L(p, "excerpt"), points: lines(L(p, "includes")).slice(0, 5),
      });
    });
    return out.filter((c) => c.from > 0);
  }, [cars, raw, products, icePackages, iceWindows, tripPackages, en, t]);
}
