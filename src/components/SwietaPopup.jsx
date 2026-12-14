import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useStore } from "../lib/store";
import { cookieChoice } from "./CookieBar";
import { automated } from "../lib/popup";
import { bwOn } from "../lib/blackweek";
import { SW_PATH, swOn, swSeen, swMinimise, swAllowedOn } from "../lib/swieta";
import { vsrc } from "../lib/video";
import "./swpopup.css";

/* Holiday pop-up (Święta 2026) — the same behaviour as the Black Friday Weeks one: every new visit opens it
   once after the cookie choice; closing it flies the card into the bottom-left corner, where a small badge
   stays for the rest of the visit. Inside: the campaign film ("Najszybszy prezent na święta! Voucher w 3 minuty!")
   in a gold frame and a gold button to /swieta-2026. Off (panel switch), for bots, in the panel, in checkouts
   and on the campaign pages: nothing. Black Friday Weeks, if switched on, goes first. */
const PILL = { left: 16, bottom: 16, w: 232, wM: 172 };
const FILM = "/assets/swieta/loop.webm";
const POSTER = "/assets/swieta/loop-poster.webp";

export default function SwietaPopup() {
  const { raw, isAdmin, cmsMode, lang } = useStore();
  const en = lang === "en";
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const on = swOn(raw) && !bwOn(raw);
  const [state, setState] = useState(() => (swSeen() ? "min" : "wait"));   // wait | open | closing | min
  const [fly, setFly] = useState(null);
  const card = useRef(null);
  const where = useRef(pathname); where.current = pathname;
  const bot = useRef(automated()).current;

  useEffect(() => {
    if (!on || bot || state !== "wait") return;
    let t0 = 0;
    const iv = setInterval(() => {
      if (document.visibilityState !== "visible" || !cookieChoice() || !swAllowedOn(where.current)) { t0 = 0; return; }
      if (!t0) t0 = Date.now();
      if (Date.now() - t0 >= 700) { clearInterval(iv); setState("open"); }
    }, 150);
    return () => clearInterval(iv);
  }, [on, bot, state]);

  // the poster is fetched in the background so the card never opens empty
  useEffect(() => { if (on && !bot && state === "wait") { const im = new Image(); im.src = POSTER; } }, [on, bot, state]);

  useEffect(() => { if (state === "open" && !swAllowedOn(pathname)) { swMinimise(); setState("min"); } }, [pathname, state]);

  useEffect(() => {
    if (state !== "open") return;
    const key = (e) => e.key === "Escape" && close();
    window.addEventListener("keydown", key);
    document.documentElement.classList.add("swp-lock");
    return () => { window.removeEventListener("keydown", key); document.documentElement.classList.remove("swp-lock"); };
  }); // eslint-disable-line react-hooks/exhaustive-deps

  function close() {
    if (state !== "open") return;
    swMinimise();
    const el = card.current;
    const r = el?.getBoundingClientRect();
    if (!r || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setState("min"); return; }
    const w = window.innerWidth <= 560 ? PILL.wM : PILL.w;
    const s = w / r.width;
    const tx = PILL.left - r.left, ty = window.innerHeight - PILL.bottom - r.height * s - r.top;
    setFly({ transform: `translate(${tx}px, ${ty}px) scale(${s})` });
    setState("closing");
    setTimeout(() => { setState("min"); setFly(null); }, 640);
  }
  const go = () => { swMinimise(); setState("min"); navigate(SW_PATH); };
  const cta = en ? "BUY A GIFT" : "KUP PREZENT";

  if (!on || bot || (isAdmin && cmsMode)) return null;

  if (state === "min") {
    if (!swAllowedOn(pathname)) return null;
    return (
      <button type="button" className="swp-pill" onClick={go} aria-label={en ? "Christmas voucher — buy a gift" : "Voucher świąteczny — kup prezent"}>
        <span className="swp-pill__img"><video src={vsrc(FILM)} poster={POSTER} muted loop playsInline autoPlay preload="metadata" aria-hidden="true" /></span>
        <span className="swp-pill__cta"><GiftIco />{cta} <i>›</i></span>
      </button>
    );
  }
  if (state !== "open" && state !== "closing") return null;
  return (
    <div className={`swp ${state === "closing" ? "is-closing" : ""}`} role="dialog" aria-modal="true" aria-label={en ? "Christmas voucher" : "Voucher świąteczny"}>
      <div className="swp__bg" onClick={close} />
      <div className="swp__card" ref={card} style={fly || undefined}>
        <div className="swp__film">
          <video src={vsrc(FILM)} poster={POSTER} muted loop playsInline autoPlay preload="auto" />
          <span className="swp__sweep" aria-hidden="true" />
        </div>
        <div className="swp__bar">
          <div className="swp__txt">
            <span className="swp__eyebrow">{en ? "CHRISTMAS 2026 · FASTLINE RACING ACADEMY" : "ŚWIĘTA 2026 · FASTLINE RACING ACADEMY"}</span>
            <b>{en ? "A voucher in 3 minutes — by e-mail or in a gift box" : "Voucher w 3 minuty — na maila albo w pudełku prezentowym"}</b>
          </div>
          <button type="button" className="swp__cta" onClick={go}><GiftIco />{cta} <i>›</i></button>
        </div>
        <button type="button" className="swp__x" onClick={close} aria-label={en ? "Close" : "Zamknij"}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" /></svg>
        </button>
      </div>
    </div>
  );
}

const GiftIco = () => (
  <svg className="swp__gift" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 12v9H4v-9" /><path d="M2 7h20v5H2z" /><path d="M12 22V7" /><path d="M12 7H7.5a2.5 2.5 0 1 1 0-5C11 2 12 7 12 7z" /><path d="M12 7h4.5a2.5 2.5 0 1 0 0-5C13 2 12 7 12 7z" /></svg>
);
