import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { createPortal } from "react-dom";
import { useStore } from "../lib/store";
import Nav from "../sections/Nav";
import Footer from "../sections/Footer";
import CmsBar from "../sections/CmsBar";
import ScrollProgress from "../sections/ScrollProgress";
import { EText } from "../components/Editable";
import { GiftVoucher, Flake, GiftIcon } from "../components/GiftVoucher";
import { useRevealOnScroll } from "../lib/hooks";
import { vsrc } from "../lib/video";
import { useSeo } from "../lib/seo";
import { useGiftCats, giftKey, findGift } from "../lib/giftCats";
import { swOn } from "../lib/swieta";
import { fmtZl } from "../lib/flota";
import { fmtEur } from "../lib/ice";
import "../sections/swieta.css";

/* /swieta-2026 — hidden holiday page (only by the link: not in the menu, sitemap or prerender, noindex).
   Hero with the fleet in Santa hats and the looped campaign film, three steps, final CTA → the configurator. */
export default function Swieta() {
  const { t, lang, raw, isAdmin } = useStore();
  const on = swOn(raw);
  useSeo({ title: "Voucher świąteczny — prezent na torze", path: "/swieta-2026", noindex: true, description: t("sw.lead") });
  useRevealOnScroll([]);
  const go = "/swieta-2026/voucher";

  if (!on && !isAdmin) return (
    <div className="sw">
      <Nav />
      <main>
        <section className="sw-hero sw-hero--off">
          <div className="sw-velvet" />
          <div className="container sw-off">
            <span className="sw-eyebrow">ŚWIĘTA 2026 · FASTLINE RACING ACADEMY</span>
            <h1 className="sw-h2">{lang === "en" ? "THE CHRISTMAS CAMPAIGN HAS ENDED" : "AKCJA ŚWIĄTECZNA ZAKOŃCZONA"}</h1>
            <p className="sw-body">{lang === "en" ? "Gift vouchers are available all year round." : "Vouchery prezentowe kupisz u nas przez cały rok."}</p>
            <Link to="/voucher" className="sw-btn sw-btn--gold"><GiftIcon />{lang === "en" ? "BUY A VOUCHER" : "KUP VOUCHER"}<span className="btn__arrow">›</span></Link>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );

  return (
    <div className="sw">
      <ScrollProgress />
      <Nav />
      <main>
        {!on && <div className="sw-teststrip sw-offstrip"><b>WYŁ.</b> AKCJA WYŁĄCZONA — widzisz stronę, bo jesteś zalogowany jako administrator. Klienci widzą „akcja zakończona”.</div>}
        <section className="sw-hero">
          <div className="sw-velvet" />
          <span className="sw-spark" style={{ left: "8%", top: "22%" }} /><span className="sw-spark" style={{ left: "46%", top: "12%", animationDelay: "-1.2s" }} /><span className="sw-spark" style={{ left: "90%", top: "30%", animationDelay: "-2.1s" }} />
          <div className="container sw-hero__grid">
            <div className="sw-hero__text">
              <EText id="sw.eyebrow" as="span" className="sw-eyebrow reveal-up" />
              <h1 className="sw-h1 reveal-up rv-d1"><EText id="sw.title1" /><br /><EText id="sw.title2" className="sw-gold" /></h1>
              <EText id="sw.lead" as="p" className="sw-lead reveal-up rv-d2" multiline />
              <EText id="sw.body" as="p" className="sw-body reveal-up rv-d3" multiline />
              <div className="sw-hero__row reveal-up rv-d4">
                <Link to={go} className="sw-btn"><GiftIcon />{t("sw.cta")}<span className="btn__arrow">›</span></Link>
                <a href="#jak-to-dziala" className="sw-btn sw-btn--ghost" onClick={(e) => { e.preventDefault(); document.getElementById("jak-to-dziala")?.scrollIntoView({ behavior: "smooth", block: "start" }); }}><EText id="sw.how" /></a>
              </div>
              <EText id="sw.tag" as="p" className="sw-tag reveal-up rv-d5" />
            </div>
            <div className="sw-hero__side">
            <div className="sw-hero__cars" aria-hidden="true">
              <Flake className="sw-hero__flake" />
              <Flake className="sw-hero__flake sw-hero__flake--2" />
              <div className="sw-car sw-car--back">
                <img src="/assets/swieta/porsche.webp" alt="" width="900" height="300" fetchpriority="high" />
              </div>
              <div className="sw-car sw-car--front">
                <img src="/assets/swieta/supra.webp" alt="" width="900" height="283" />
              </div>
              <div className="sw-road"><span /></div>
            </div>
            <Countdown en={lang === "en"} />
            </div>
          </div>
          <DownArrow en={lang === "en"} />

          <div className="container">
            <GiftGrid en={lang === "en"} />
          </div>
        </section>

        <section className="sw-steps" id="jak-to-dziala">
          <div className="sw-steps__bg" />
          <div className="container">
            <div className="sw-steps__head">
              <EText id="sw.stepsEyebrow" as="span" className="sw-eyebrow sw-eyebrow--gold reveal-up" />
              <EText id="sw.stepsTitle" as="h2" className="sw-h2 reveal-up rv-d1" />
            </div>
            <ol className="sw-steps__list">
              {[
                { n: 1, i: <GiftIcon />, tt: "sw.s1t", d: "sw.s1d" },
                { n: 2, i: <PenIcon />, tt: "sw.s2t", d: "sw.s2d" },
                { n: 3, i: <MailIcon />, tt: "sw.s3t", d: "sw.s3d" },
              ].map((s, k) => (
                <li key={s.n} className={`sw-step reveal-up rv-d${k + 1}`}>
                  <span className="sw-step__n">{s.n}</span>
                  <span className="sw-step__ico">{s.i}</span>
                  <EText id={s.tt} as="h3" className="sw-step__t" />
                  <EText id={s.d} as="p" className="sw-step__d" multiline />
                  {k < 2 && <span className="sw-step__link" />}
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="sw-final">
          <div className="sw-final__stripes" />
          <div className="container sw-final__grid">
            <div className="sw-final__card reveal-scale">
              <GiftVoucher lang={lang} name={lang === "en" ? "Your loved one" : "Twojego bliskiego"} title={lang === "en" ? "SPORT DRIVING TRAINING ON TRACK" : "SZKOLENIE JAZDY SPORTOWEJ NA TORZE"} lines={[lang === "en" ? "Tor Łódź" : "Tor Łódź", lang === "en" ? "Package Experience - 3 sessions" : "Pakiet Experience - 3 sesje", "Porsche / Supra / Alpine"]} />
              <span className="sw-final__shine" />
            </div>
            <div className="sw-final__text">
              <EText id="sw.finalEyebrow" as="span" className="sw-eyebrow sw-eyebrow--gold reveal-up" />
              <EText id="sw.finalTitle" as="h2" className="sw-h2 reveal-up rv-d1" />
              <EText id="sw.finalSub" as="p" className="sw-body reveal-up rv-d2" multiline />
              <Link to={go} className="sw-btn sw-btn--gold reveal-up rv-d3"><GiftIcon />{t("sw.cta")}<span className="btn__arrow">›</span></Link>
            </div>
          </div>
        </section>

        {/* the campaign film closes the page (moved from under the hero 16.12) */}
        <section className="sw-hero sw-film">
          <div className="sw-velvet" />
          <div className="container">
            <VideoCard />
          </div>
        </section>
      </main>
      <Footer />
      <CmsBar />
    </div>
  );
}

/* "there is more below": sits under the hero; while its place is still below the fold (low screens, phones)
   it floats at the bottom edge of the screen until the visitor starts scrolling */
function DownArrow({ en }) {
  const ref = useRef(null);
  const [float, setFloat] = useState(false);
  useEffect(() => {
    const on = () => { const el = ref.current; if (el) setFloat(window.scrollY < 60 && el.getBoundingClientRect().bottom > window.innerHeight - 8); };
    on();
    const ro = new ResizeObserver(on); ro.observe(document.body);
    window.addEventListener("scroll", on, { passive: true }); window.addEventListener("resize", on);
    return () => { ro.disconnect(); window.removeEventListener("scroll", on); window.removeEventListener("resize", on); };
  }, []);
  return (
    <div className="sw-down" ref={ref}>
      <a href="#prezenty" className={float ? "is-float" : ""} aria-label={en ? "See the gifts" : "Zobacz prezenty"} onClick={(e) => { e.preventDefault(); document.getElementById("prezenty")?.scrollIntoView({ behavior: "smooth", block: "start" }); }}>
        <span>{en ? "SEE THE GIFTS" : "ZOBACZ PREZENTY"}</span>
        <i><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v15M5 12.5l7 7 7-7" /></svg></i>
      </a>
    </div>
  );
}

/* countdown to Christmas Eve, under the checkered road — only the running time, never the end date */
const SW_END = new Date("2026-12-24T23:59:59+01:00").getTime();
function Countdown({ en }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const iv = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(iv); }, []);
  const left = Math.max(0, SW_END - now);
  if (!left) return null;
  const s = Math.floor(left / 1000);
  const parts = [[Math.floor(s / 86400), en ? "DAYS" : "DNI"], [Math.floor(s / 3600) % 24, en ? "HRS" : "GODZ"], [Math.floor(s / 60) % 60, "MIN"], [s % 60, "SEK"]];
  return (
    <div className="sw-count reveal-up rv-d3" role="timer" aria-label={en ? "Time left" : "Pozostały czas"}>
      <span className="sw-count__lbl">{en ? "ORDER BEFORE CHRISTMAS" : "ZDĄŻ PRZED ŚWIĘTAMI"}</span>
      <div className="sw-count__row">
        {parts.map(([v, l], i) => (
          <div key={l} className="sw-count__cell">
            {i > 0 && <i aria-hidden="true">:</i>}
            <b key={v}>{String(v).padStart(2, "0")}</b><small>{l}</small>
          </div>
        ))}
      </div>
    </div>
  );
}

/* every gift under the film, 3 in a row; a click opens the product card, its button opens the configurator
   with that product already picked (/swieta-2026/voucher?prezent=<id>) */
function GiftGrid({ en }) {
  const cats = useGiftCats();
  const [sp, setSp] = useSearchParams();
  // the open card lives in the URL: /swieta-2026?prezent=heels opens it straight away (links for ads / messages)
  const open = findGift(cats, sp.get("prezent"));
  const setOpen = (c) => setSp((prev) => {
    const n = new URLSearchParams(prev);
    if (c) n.set("prezent", giftKey(c)); else n.delete("prezent");
    return n;
  }, { replace: true });
  useRevealOnScroll([cats.length]);
  if (!cats.length) return null;
  const money = (n, c) => (c === "EUR" ? fmtEur(n, "EUR") : fmtZl(n));
  const unit = (c) => (c.kind === "ice" ? (en ? "gross" : "brutto") : (en ? "net" : "netto"));
  return (
    <div className="sw-gifts" id="prezenty">
      <div className="sw-gifts__head reveal-up">
        <span className="sw-eyebrow">{en ? "PICK THE GIFT" : "WYBIERZ PREZENT"}</span>
        <h2 className="sw-h2">{en ? "A GIFT THAT RAISES THE PULSE" : "PREZENT, KTÓRY PRZYSPIESZA TĘTNO"}</h2>
      </div>
      <div className="sw-gifts__grid">
        {cats.map((c, i) => (
          <button key={c.id} type="button" className={`sw-gift reveal-up rv-d${(i % 3) + 1}`} style={{ ["--cc"]: c.color }} onClick={() => setOpen(c)}>
            <span className="sw-gift__img">{c.photo && <img src={c.photo} alt="" loading="lazy" sizes="(max-width: 600px) 92vw, (max-width: 1000px) 46vw, 380px" style={c.pos ? { objectPosition: c.pos } : undefined} />}<i className="sw-gift__more">{en ? "DETAILS" : "SZCZEGÓŁY"} ›</i></span>
            <span className="sw-gift__body">
              <b>{c.title}</b>
              <small>{c.sub}</small>
              <em>{en ? "from" : "od"} {money(c.from, c.cur)} <i>{unit(c)}</i></em>
            </span>
          </button>
        ))}
      </div>
      {open && <GiftCard c={open} en={en} money={money} unit={unit} onClose={() => setOpen(null)} />}
    </div>
  );
}

function GiftCard({ c, en, money, unit, onClose }) {
  const nav = useNavigate();
  useEffect(() => {
    const key = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    document.documentElement.classList.add("sw-lock");
    return () => { window.removeEventListener("keydown", key); document.documentElement.classList.remove("sw-lock"); };
  }, [onClose]);
  const opts = c.kind === "heels" ? c.packages.map((p) => [p.name, `${money(p.price, "PLN")} ${unit(c)} · ${en ? "per person" : "za osobę"}`])
    : c.kind === "product" ? (c.variants || []).map((v) => [v.name, `${money(v.price, c.cur)} ${unit(c)}`])
    : c.kind === "trip" ? (c.packages || []).map((p) => [p.name_pl, `${money(p.price, p.currency || c.cur)} ${unit(c)}`]) : [];
  const pick = () => nav(`/swieta-2026/voucher?prezent=${encodeURIComponent(giftKey(c))}`);
  // portal: the hero section is its own stacking context, the card has to sit above the fixed menu
  return createPortal(
    <div className="sw sw-gc" role="dialog" aria-modal="true" aria-label={c.title}>
      <div className="sw-gc__bg" onClick={onClose} />
      <div className="sw-gc__card" style={{ ["--cc"]: c.color }}>
        <button type="button" className="sw-gc__x" onClick={onClose} aria-label={en ? "Close" : "Zamknij"}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" /></svg></button>
        <div className="sw-gc__img">{c.photo && <img src={c.photo} alt="" sizes="(max-width: 760px) 100vw, 480px" style={c.pos ? { objectPosition: c.pos } : undefined} />}</div>
        <div className="sw-gc__body">
          <span className="sw-gc__eyebrow">{en ? "CHRISTMAS VOUCHER" : "VOUCHER ŚWIĄTECZNY"}</span>
          <h3>{c.title}</h3>
          <small className="sw-gc__sub">{c.sub}</small>
          {c.desc && <p>{c.desc}</p>}
          {c.points?.length > 0 && <ul>{c.points.map((p) => <li key={p}>{p}</li>)}</ul>}
          {opts.length > 0 && <div className="sw-gc__opts">{opts.map(([n, pr]) => <div key={n}><b>{n}</b><span>{pr}</span></div>)}</div>}
          <div className="sw-gc__foot">
            <div className="sw-gc__price"><small>{en ? "from" : "od"}</small><b>{money(c.from, c.cur)}</b><i>{unit(c)}</i></div>
            <button type="button" className="sw-btn sw-btn--gold" onClick={pick}><GiftIcon />{en ? "CHOOSE THIS GIFT" : "WYBIERAM TEN PREZENT"}<span className="btn__arrow">›</span></button>
          </div>
          <p className="sw-gc__note">{en ? "Open voucher or a fixed date · valid 12 months · e-mail in 3 minutes or a printed voucher in a gift box (free)" : "Voucher otwarty albo konkretny termin · ważny 12 miesięcy · e-mail w 3 minuty albo wydruk w pudełku prezentowym (gratis)"}</p>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/* the looped campaign film in a gift-wrapped card: ribbons cross it, tilts flat as it scrolls in */
function VideoCard() {
  const ref = useRef(null);
  const vid = useRef(null);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    let raf = 0;
    const tick = () => {
      raf = 0;
      const r = el.getBoundingClientRect(), vh = window.innerHeight;
      const p = Math.min(1, Math.max(0, (vh - r.top) / (vh * 0.6)));   // 0 = just below the fold, 1 = well in view
      el.style.setProperty("--vp", p.toFixed(3));
    };
    const on = () => { if (!raf) raf = requestAnimationFrame(tick); };
    tick();
    window.addEventListener("scroll", on, { passive: true }); window.addEventListener("resize", on);
    // the film only plays while it is on screen
    const io = new IntersectionObserver(([e]) => { const v = vid.current; if (!v) return; if (e.isIntersecting) v.play().catch(() => {}); else v.pause(); }, { threshold: 0.15 });
    io.observe(el);
    return () => { window.removeEventListener("scroll", on); window.removeEventListener("resize", on); io.disconnect(); if (raf) cancelAnimationFrame(raf); };
  }, []);
  return (
    <div className="sw-video" ref={ref}>
      <div className="sw-video__frame">
        <video ref={vid} src={vsrc("/assets/swieta/loop.webm")} poster="/assets/swieta/loop-poster.webp" muted loop playsInline autoPlay preload="metadata" />
        <span className="sw-video__rib sw-video__rib--v" /><span className="sw-video__rib sw-video__rib--h" />
      </div>
    </div>
  );
}

const PenIcon = () => (
  <svg className="sw-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l1.2-4.6L16 4.6a2 2 0 0 1 2.8 0l.6.6a2 2 0 0 1 0 2.8L8.6 18.8 4 20zM14.5 6l3.5 3.5M4 20h16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" /></svg>
);
const MailIcon = () => (
  <svg className="sw-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18v12H3zM3 7l9 7 9-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /></svg>
);
