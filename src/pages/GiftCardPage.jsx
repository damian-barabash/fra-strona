import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useStore } from "../lib/store";
import { adminCall } from "../lib/api";
import Nav from "../sections/Nav";
import CmsBar from "../sections/CmsBar";
import { GiftCard } from "../components/GiftCard";
import { LockerButton } from "../components/LockerPicker";
import { addressOf } from "../lib/inpost";
import { GC_PATH, CARD_MIN, CARD_MAX, SLIDER, posToZl, zlToPos, nudgeZl, cardZl } from "../lib/giftcard";
import { gross, round2 } from "../lib/vat";
import { viewContent, addToCart, initiateCheckout } from "../lib/pixel";
import { useSeo, breadcrumbs } from "../lib/seo";

/* /gift-card — one screen: the card on the left shows what is typed on the right.
   Amount + name + delivery → Tpay; the paid card (PDF) comes by e-mail, optionally also printed to an InPost locker. */
const TX = {
  pl: {
    h: "Gift Card", lead: "Karta podarunkowa na jazdę z Fastline Racing Academy. Ty wybierasz kwotę, obdarowana osoba wybiera auto, tor i termin.",
    facts: ["Ważna 12 miesięcy", "Niewykorzystana kwota zostaje na karcie", "Działa na szkolenia, Race Taxi, Laponię i wyprawy"],
    for: "Dla kogo", forPh: "np. Patryka Masłowskiego", sum: "Kwota netto", min: `od ${cardZl(CARD_MIN)}`, deliv: "Jak dostarczyć",
    mail: "Na e-mail", mailD: "PDF od razu po płatności", post: "E-mail + wydruk", postD: "Paczkomat InPost", free: "gratis",
    phone: "Telefon dla InPost", name: "Twoje imię i nazwisko", email: "Twój e-mail", pay: "Kup Gift Card", busy: "Przechodzę do płatności…", total: "Do zapłaty z VAT 23%",
    legal: "Płatność online przez Tpay.", rules: "Regulamin płatności",
    e: { for: "Wpisz, dla kogo jest karta", sum: `Od ${cardZl(CARD_MIN)} do ${cardZl(CARD_MAX)} netto`, locker: "Wybierz Paczkomat", phone: "Podaj numer telefonu", name: "Wpisz imię i nazwisko", email: "Sprawdź adres e-mail", net: "Nie udało się połączyć z płatnością. Spróbuj ponownie za chwilę." },
    seoT: "Gift Card — karta podarunkowa na jazdę po torze", seoD: "Gift Card Fastline Racing Academy od 950 zł netto: wpisz imię i kwotę, a kartę dostaniesz na e-mail od razu po płatności. Ważna 12 miesięcy na szkolenia i wyprawy.",
  },
  en: {
    h: "Gift Card", lead: "A gift card for driving with Fastline Racing Academy. You choose the amount, they choose the car, the track and the date.",
    facts: ["Valid for 12 months", "What is not used stays on the card", "Works for training, Race Taxi, Lapland and trips"],
    for: "Who is it for", forPh: "e.g. John Smith", sum: "Net amount", min: `from ${cardZl(CARD_MIN)}`, deliv: "Delivery",
    mail: "By e-mail", mailD: "PDF right after payment", post: "E-mail + printed", postD: "InPost locker", free: "free",
    phone: "Phone for InPost", name: "Your full name", email: "Your e-mail", pay: "Buy the Gift Card", busy: "Opening the payment…", total: "To pay incl. 23% VAT",
    legal: "Online payment by Tpay.", rules: "Payment terms",
    e: { for: "Enter who the card is for", sum: `${cardZl(CARD_MIN)} to ${cardZl(CARD_MAX)} net`, locker: "Pick a locker", phone: "Enter a phone number", name: "Enter your full name", email: "Check the e-mail", net: "Could not reach the payment. Please try again in a moment." },
    seoT: "Gift Card for a track drive", seoD: "Fastline Racing Academy Gift Card from 950 zł net: enter a name and an amount, the card arrives by e-mail right after payment. Valid for 12 months.",
  },
};
const ORDER = ["for", "sum", "locker", "phone", "name", "email"];

export default function GiftCardPage() {
  const { lang, createGiftCardBooking } = useStore();
  const X = TX[lang === "en" ? "en" : "pl"];
  const [f, setF] = useState({ for: "", sum: "1500", name: "", email: "", phone: "" });
  const [post, setPost] = useState(false);
  const [locker, setLocker] = useState(null);
  const [fee, setFee] = useState(0);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const form = useRef(null), tilt = useRef(null);
  const amount = Number(f.sum) || 0;
  const set = (k) => (e) => { const v = e.target.value; setErr(""); setF((o) => ({ ...o, [k]: k === "sum" ? v.replace(/\D/g, "").replace(/^0+/, "").slice(0, 6) : v })); };
  const setSum = (n) => { setErr(""); setF((o) => ({ ...o, sum: String(n) })); };
  // keys move the slider by round amounts (a step of the track would be a few zł at the low end)
  const slideKey = (e) => {
    const dir = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (!dir) return;
    e.preventDefault(); setSum(nudgeZl(amount, dir));
  };

  useSeo({ title: X.seoT, description: X.seoD, path: GC_PATH, lang, image: "/assets/giftcard/card-print.jpg", jsonld: breadcrumbs([{ name: "Gift Card", path: GC_PATH }]) });
  useEffect(() => {
    window.scrollTo({ top: 0 });
    viewContent({ name: "Gift Card", id: "gift-card" });
    adminCall("", "gift.info", {}).then((r) => r?.ok && setFee(Number(r.inpost_net) || 0)).catch(() => {});
    // back from the gateway with the browser's button: the page comes out of the cache with the button still busy
    const back = (e) => e.persisted && setBusy(false);
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);

  const bad = {
    for: f.for.trim().length < 2, sum: amount < CARD_MIN || amount > CARD_MAX,
    locker: post && !locker, phone: post && f.phone.replace(/\D/g, "").length < 9,
    name: f.name.trim().length < 2, email: !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email.trim()),
  };
  const show = (k) => tried && bad[k];
  const total = round2(gross(amount) + (post ? gross(fee) : 0));   // the amount is net, like every price on the site

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setTried(true); setErr("");
    const first = ORDER.find((k) => bad[k]);
    if (first) { form.current?.querySelector(`[data-f="${first}"]`)?.focus(); return; }
    setBusy(true);
    addToCart({ name: "Gift Card", id: "gift-card", price: amount }); initiateCheckout();
    const r = await createGiftCardBooking({
      amount, to_pay: total, voucher_for: f.for.trim(), full_name: f.name.trim(), email: f.email.trim(), delivery: post ? "inpost" : "email",
      delivery_data: post ? { locker: locker.code, phone: f.phone.trim(), address: addressOf(locker) } : null,
    }).catch(() => null);
    const go = r?.ok && (r.payment_url || (r.paid && `/platnosc?order=${r.id}`));
    if (go) { window.location.assign(go); return; }
    setBusy(false); setErr((lang !== "en" && r?.error) || X.e.net);
  };

  // the card leans a little towards the pointer
  const move = (e) => {
    const el = tilt.current; if (!el || e.pointerType !== "mouse") return;
    const r = e.currentTarget.getBoundingClientRect();
    el.style.setProperty("--ry", `${((e.clientX - r.left) / r.width - 0.5) * 7}deg`);
    el.style.setProperty("--rx", `${(0.5 - (e.clientY - r.top) / r.height) * 5}deg`);
  };
  const rest = () => { tilt.current?.style.setProperty("--ry", "0deg"); tilt.current?.style.setProperty("--rx", "0deg"); };
  const field = (k, label, props = {}, after = null) => (
    <label className={`gcp-f gcp-f--${k} ${show(k) ? "is-bad" : ""}`}>
      <span className="gcp-f__l">{show(k) ? X.e[k] : label}</span>
      <span className="gcp-f__box"><input data-f={k} value={f[k]} onChange={set(k)} aria-invalid={show(k)} {...props} />{after}</span>
    </label>
  );

  return (
    <div className="gcp-page">
      <Nav />
      <main className="gcp">
        <section className="gcp-stage" onPointerMove={move} onPointerLeave={rest}>
          <span className="gcp-stage__flag" aria-hidden="true" />
          <div className="gcp-head"><h1>{X.h}</h1><p>{X.lead}</p></div>
          <div className="gcp-show"><div className="gcp-in"><div className="gcp-tilt" ref={tilt}>
            <GiftCard name={f.for} amount={amount} lang={lang} /><span className="gcp-shine" aria-hidden="true" />
          </div></div></div>
          <ul className="gcp-facts">{X.facts.map((t) => <li key={t}>{t}</li>)}</ul>
        </section>

        <form className="gcp-form" ref={form} onSubmit={submit} noValidate>
          <div className="gcp-form__in">
            <div className="gcp-row gcp-row--main">
              {field("for", X.for, { placeholder: X.forPh, maxLength: 40, autoComplete: "off" })}
              {field("sum", `${X.sum} · ${X.min}`, { inputMode: "numeric", autoComplete: "off", "aria-label": X.sum }, <i>zł</i>)}
            </div>
            <div className="gcp-range" style={{ ["--p"]: zlToPos(amount) / SLIDER }}>
              <input type="range" min="0" max={SLIDER} step="1" value={zlToPos(amount)} aria-label={X.sum} aria-valuetext={cardZl(amount)}
                onChange={(e) => setSum(posToZl(Number(e.target.value)))} onKeyDown={slideKey} />
              <div className="gcp-range__ends" aria-hidden="true"><span>{cardZl(CARD_MIN)}</span><span>{cardZl(CARD_MAX)}</span></div>
            </div>
            <div className="gcp-del" role="radiogroup" aria-label={X.deliv}>
              {[[false, X.mail, X.mailD], [true, X.post, `${X.postD} · ${fee > 0 ? `+${cardZl(gross(fee))}` : X.free}`]].map(([v, a, b]) => (
                <button type="button" role="radio" key={a} aria-checked={post === v} className={post === v ? "on" : ""} onClick={() => setPost(v)}><b>{a}</b><small>{b}</small></button>
              ))}
            </div>
            {post && (
              <div className="gcp-row gcp-post">
                <div className={`gcp-f gcp-f--locker ${show("locker") ? "is-bad" : ""}`}>
                  <span className="gcp-f__l">{show("locker") ? X.e.locker : "Paczkomat"}</span>
                  <LockerButton value={locker} onPick={setLocker} en={lang === "en"} data-f="locker" />
                </div>
                {field("phone", X.phone, { type: "tel", autoComplete: "tel", placeholder: "600 700 800", maxLength: 20 })}
              </div>
            )}
            <div className="gcp-row">
              {field("name", X.name, { autoComplete: "name", maxLength: 120 })}
              {field("email", X.email, { type: "email", autoComplete: "email", maxLength: 160 })}
            </div>
            <div className="gcp-pay">
              <div className="gcp-pay__sum"><span>{X.total}</span><b>{cardZl(total)}</b></div>
              <button className="gcp-buy" disabled={busy}>{busy ? X.busy : <>{X.pay} <i aria-hidden="true">›</i></>}</button>
            </div>
            {err ? <p className="gcp-err" role="alert">{err}</p>
              : <p className="gcp-legal">{X.legal} <Link to="/regulamin-platnosci">{X.rules}</Link></p>}
          </div>
        </form>
      </main>
      <CmsBar />
    </div>
  );
}
