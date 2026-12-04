import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useStore } from "../lib/store";
import Nav from "../sections/Nav";
import Footer from "../sections/Footer";
import CmsBar from "../sections/CmsBar";
import ScrollProgress from "../sections/ScrollProgress";
import { fmtEur, fmtDay, addDays, startDates, iceDateRange } from "../lib/ice";
import IceCalendar from "../components/IceCalendar";
import ProductCard from "../components/ProductCard";
import StepTag from "../components/StepTag";
import InvoiceFields from "../components/InvoiceFields";
import { EMPTY_INVOICE, invoiceProblem, invoicePayload } from "../lib/invoice";
import { fmtGross, netOfGross } from "../lib/vat";
import { usePayRedirect } from "../lib/pay";
import { addToCart } from "../lib/pixel";
import { useDiscount, valueLabel } from "../lib/discount";
import { DiscountField } from "../components/Discount";
import { fmtMoney } from "../lib/vat";
import { fmtZl } from "../lib/flota";
import "../sections/laponia.css";
import "../sections/productcard.css";
import { useSeo, breadcrumbs, SITE, clip } from "../lib/seo";

const lines = (x) => String(x || "").split("\n").map((v) => v.trim()).filter(Boolean);

/* The ice configurator: PAKIET → TERMIN (a start date inside the CMS season window) → DANE → PŁATNOŚĆ.
   Prices and the window come from the CMS; the total is recomputed server-side on submit. */
export default function RezerwacjaIce() {
  const { search } = useLocation();
  return <RezerwacjaIceFlow key={search} />;
}
function RezerwacjaIceFlow() {
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const { icePackages, iceWindows, products, raw, t, L, lang, createIceBooking } = useStore();
  useSeo({ title: "Rezerwacja Ice Driving Experience — Laponia", path: "/rezerwacja-ice", description: "Zarezerwuj Ice Driving Experience w Kuusamo: pakiet, termin w sezonie zimowym, jazda po zamarzniętych jeziorach na oponach z kolcami z instruktorem 1:1.", jsonld: breadcrumbs([{ name: "Rezerwacja Laponia", path: "/rezerwacja-ice" }]) });

  const preset = sp.get("pkg");
  const [pkg, setPkg] = useState(null);
  const [win, setWin] = useState(null);
  const [start, setStart] = useState("");
  const [persons, setPersons] = useState(1);
  const [form, setForm] = useState({ full_name: "", email: "", phone: "", note: "" });
  const [inv, setInv] = useState(EMPTY_INVOICE);
  const [stepIdx, setStepIdx] = useState(preset ? 1 : 0);
  const [err, setErr] = useState("");

  useEffect(() => { window.scrollTo({ top: 0 }); }, []);
  useEffect(() => { // presets resolve after the async load
    if (preset && !pkg) {
      const found = icePackages.find((x) => x.id === preset);
      if (found) setPkg(found);
    }
  }, [preset, icePackages, pkg]);
  useEffect(() => { if (!win && iceWindows.length) setWin(iceWindows[0]); }, [iceWindows, win]);

  const days = pkg?.days || 1;
  const allowed = useMemo(() => new Set(startDates(win, days)), [win, days]);
  // a package switch (or a day sold out meanwhile) can strand the picked start date — drop it
  useEffect(() => { if (start && win && !allowed.has(start)) setStart(""); }, [allowed, start, win]);
  const end = start ? addDays(start, days - 1) : "";
  // Lapland prices are gross (VAT included) — the card and the discount math take the net derived from it
  const total = (pkg?.price || 0) * persons;
  const net = netOfGross(total);
  const entry = preset ? 1 : 0;   // the step the visitor starts on
  const disc = useDiscount({ kind: "ice", firstStep: stepIdx === entry });
  const pv = disc.preview({ package_id: pkg?.id, net, currency: pkg?.currency || "EUR", persons });
  const discOn = !!(pv?.ok && pv.ready && pv.off > 0);

  const STEPS = ["pakiet", "termin", "produkt", "dane", "platnosc"];
  const laponia = products.find((x) => x.slug === "ice-driving-laponia");
  const eurRate = parseFloat(String(raw("ice.eurRate").pl || "4.35").replace(",", ".")) || 4.35;
  const step = STEPS[stepIdx];

  const canNext =
    step === "pakiet" ? !!pkg :
    step === "termin" ? !!start :
    step === "produkt" ? true :
    step === "dane" ? !!(form.full_name.trim() && /.+@.+\..+/.test(form.email) && form.phone.trim() && !invoiceProblem(inv)) :
    true;

  const goNext = () => {
    if (!canNext) {
      setErr(
        step === "pakiet" ? t("ice.errPkg") :
        step === "termin" ? t("ice.errDate") : (form.full_name.trim() && /.+@.+\..+/.test(form.email) && form.phone.trim() && invoiceProblem(inv)) ? t(invoiceProblem(inv)) : t("ice.errData"),
      );
      return;
    }
    setErr("");
    if (step === "produkt") addToCart();
    setStepIdx((i) => Math.min(STEPS.length - 1, i + 1));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const goPrev = () => {
    setErr("");
    if (stepIdx === 0) { nav(-1); return; }
    setStepIdx((i) => Math.max(0, i - 1));
  };

  const progress = stepIdx / (STEPS.length - 1);
  const LBL = { pakiet: t("ice.sPkg"), termin: t("ice.sDate"), produkt: t("card.step"), dane: t("ice.sData"), platnosc: t("ice.sPay") };

  return (
    <div className="lp rz-ice">
      <ScrollProgress />
      <Nav />
      <Snowfall />
      <main>
        <section className="lp-sec ri-wrap">
          <div className="container">
            {/* header + frost progress */}
            <div className="ri-head">
              <div>
                <span className="lp-kicker">{t("ice.bkTitle")}</span>
                <h1 className="ri-head__title">{pkg ? L(pkg, "name") : t("ice.configTitle")}</h1>
                <div className="ri-head__product">{t("ice.bkSub")}</div>
                <div className="ri-chips">
                  {pkg && <span className="lp-frost-chip"><b>{t("ice.sPkg")}</b>{L(pkg, "name")}</span>}
                  {start && <span className="lp-frost-chip"><b>{t("ice.sDate")}</b>{fmtDay(start, lang)}{days > 1 ? ` – ${fmtDay(end, lang)}` : ""}</span>}
                  {pkg && <span className="lp-frost-chip"><b>{t("ice.total")}</b>{fmtEur(total, pkg.currency)} {t("card.grossShort")}</span>}
                  {disc.code && (disc.status === "ok" || disc.status === "landing") && (
                    <span className="lp-frost-chip" data-disc-target="3" style={disc.status === "landing" ? { opacity: 0 } : undefined}><b>{t("disc.line")}</b>{disc.code.code} · {valueLabel(disc.code, t)}</span>
                  )}
                </div>
              </div>
              <IceGauge value={step === "platnosc" ? 1 : progress} />
            </div>

            <div className="ri-steps">
              {STEPS.map((k, i) => (
                <div key={k} className={`ri-step ${i === stepIdx ? "on" : ""} ${i < stepIdx ? "done" : ""}`}>
                  <span>{i < stepIdx ? "✓" : i + 1}</span>{LBL[k]}
                </div>
              ))}
            </div>

            <div className="ri-body">
              {step === "pakiet" && (
                <div className="ri-block">
                  <StepTag n={stepIdx + 1} of={STEPS.length} title={t("ice.pickPkg")} />
                  <div className="ri-pkgs">
                    {icePackages.map((pk) => (
                      <button key={pk.id} className={`ri-pkg ${pkg?.id === pk.id ? "on" : ""}`} onClick={() => setPkg(pk)}>
                        <span className="ri-pkg__days">{pk.days}<i>{pk.days === 1 ? t("ice.day") : t("ice.days")}</i></span>
                        <span className="ri-pkg__name">{L(pk, "name")}</span>
                        <span className="ri-pkg__sessions">{L(pk, "sessions")}</span>
                        <span className="ri-pkg__price">{fmtEur(pk.price, pk.currency)} <small>{t("card.grossShort")}</small></span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {step === "termin" && (
                <div className="ri-block">
                  <StepTag n={stepIdx + 1} of={STEPS.length} title={t("ice.pickDate")} />
                  <p className="ri-sub">
                    {t("ice.windowNote")} <b>{iceDateRange(win, lang)}</b>
                    {days > 1 && <> · {t("ice.daysNote").replace("{n}", days)}</>}
                  </p>
                  <IceCalendar win={win} allowed={allowed} days={days} start={start} onPick={setStart} lang={lang} t={t} />
                  {start && (
                    <div className="ri-range">
                      <span>{t("ice.stay")}</span>
                      <b>{fmtDay(start, lang)}{days > 1 ? ` – ${fmtDay(end, lang)}` : ""}</b>
                    </div>
                  )}
                </div>
              )}

              {step === "produkt" && (
                <div className="ri-block">
                  <StepTag n={stepIdx + 1} of={STEPS.length} title={t("card.title")} />
                  <ProductCard kind="ice" color="#2a9fd0"
                    title={`${L(laponia, "title") || "ICE DRIVING EXPERIENCE"} · ${L(pkg, "name")}`}
                    subtitle={L(pkg, "desc")} code={`${pkg?.days || 1} ${pkg?.days === 1 ? t("ice.day") : t("ice.days")}`}
                    photo={laponia?.photo} photos={Array.isArray(laponia?.photos) ? laponia.photos : []}
                    price={net} currency={pkg?.currency || "EUR"} pricePln={net * eurRate}
                    lines={[[t("ice.sPkg"), L(pkg, "name")], [t("ice.sessions") || "SESJE", L(pkg, "sessions")], [t("ice.sDate"), `${fmtDay(start, lang)}${days > 1 ? ` – ${fmtDay(end, lang)}` : ""}`], [t("ice.persons"), String(persons)]]}
                    includes={lines(L(laponia, "includes"))}
                    onOrder={goNext} disc={{ d: disc, pv }}
                  />
                </div>
              )}

              {step === "dane" && (
                <div className="ri-block">
                  <StepTag n={stepIdx + 1} of={STEPS.length} title={t("flota.bk.dataTitle")} />
                  <p className="ri-sub">{t("flota.bk.dataSub")}</p>
                  <div className="ri-form">
                    <label className="ri-field"><span className="req">{t("flota.bk.name")}</span>
                      <input value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} /></label>
                    <label className="ri-field"><span className="req">{t("flota.bk.phone")}</span>
                      <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
                    <label className="ri-field"><span className="req">{t("flota.bk.email")}</span>
                      <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
                    <label className="ri-field"><span className="req">{t("ice.persons")}</span>
                      <input type="number" min="1" max="10" value={persons}
                        onChange={(e) => setPersons(Math.min(10, Math.max(1, parseInt(e.target.value, 10) || 1)))} /></label>
                    <label className="ri-field ri-field--full"><span>{t("flota.bk.note")}</span>
                      <textarea rows={2} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
                  </div>
                  <InvoiceFields value={inv} onChange={setInv} f="ri" />
                </div>
              )}

              {stepIdx === entry && <DiscountField d={disc} preview={pv} need={t("disc.needIce")} />}

              {step === "platnosc" && <StepTag n={stepIdx + 1} of={STEPS.length} title={t("flota.bk.s4")} />}
              {step === "platnosc" && (
                <PayIce t={t} create={createIceBooking} dropCode={disc.clear} payload={{
                  discount_code: pv?.ok ? disc.code?.code : undefined,
                  package_id: pkg?.id, window_id: win?.id, date_from: start, persons,
                  full_name: form.full_name, email: form.email, phone: form.phone, note: form.note, invoice: invoicePayload(inv),
                }} />
              )}
            </div>

            {step !== "platnosc" && step !== "produkt" && (
              <>
                {err && <div className="ri-err">{err}</div>}
                <div className="ri-foot">
                  <button className="btn btn--back" onClick={goPrev}><i className="btn__back">‹</i>{t("flota.bk.prev")}</button>
                  <div className="ri-foot__sum" data-disc-target="2">
                    {pkg && <span>{L(pkg, "name")}{persons > 1 ? ` · ${persons} ${t("ice.personsShort")}` : ""}</span>}
                    {total > 0 && <b>{fmtEur(total, pkg?.currency)} <small style={{ font: "600 11px var(--font-body)", color: "var(--muted)" }}>{t("card.grossShort")}</small></b>}
                    {disc.status === "ok" && pv?.ok && <em className="dsc-foot">{t("disc.line")} {discOn ? `−${fmtMoney(pv.off)}` : valueLabel(disc.code, t)}</em>}
                  </div>
                  <button className={`btn lp-btn ${!canNext ? "is-locked" : ""}`} onClick={goNext}>
                    {step === "dane" ? t("ice.pay") : t("flota.bk.next")} ›
                  </button>
                </div>
              </>
            )}
          </div>
        </section>
      </main>
      <Footer />
      <CmsBar />
    </div>
  );
}

/* payment: the ice freezes over, the pending order + Tpay transaction are created, then off to the gateway */
function PayIce({ t, create, payload, dropCode }) {
  const { phase, fill, err, retry, payWithoutCode } = usePayRedirect(create, payload, { dropCode });
  return (
    <div className="ri-pay">
      <div className="ri-ice" style={{ ["--f"]: `${fill}%` }}>
        <div className="ri-ice__fill" />
        <div className="ri-ice__crack" />
        <span className="ri-ice__pct">{`${fill}%`}</span>
      </div>
      {phase !== "error" && <div className="ri-pay__status">{phase === "redirect" ? "→ Tpay" : t("ice.freezing")}</div>}
      {phase === "error" && (
        <div className="ri-pay__done">
          <h3 className="ri-pay__title" style={{ color: "var(--red)" }}>Ups!</h3>
          <p className="ri-pay__thanks">{err}</p>
          <button className="btn lp-btn" onClick={payWithoutCode || retry}>{payWithoutCode ? t("disc.noCode") : "Spróbuj ponownie"}</button>
        </div>
      )}
    </div>
  );
}

/* frost gauge — a snowflake that travels from ❄ to ❄❄❄ as the steps advance */
function IceGauge({ value }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div className="ri-gauge" role="img" aria-label={`${pct}%`}>
      <svg viewBox="0 0 120 120" width="120" height="120">
        <circle cx="60" cy="60" r="50" fill="none" stroke="rgba(94,200,240,.2)" strokeWidth="8" />
        <circle cx="60" cy="60" r="50" fill="none" stroke="#5ec8f0" strokeWidth="8" strokeLinecap="round"
          strokeDasharray={`${(pct / 100) * 314} 314`} transform="rotate(-90 60 60)" />
        <text x="60" y="58" textAnchor="middle" fontSize="26" fill="#5ec8f0">❄</text>
        {/* the gauge sits on the dark header — the readout has to be light */}
        <text x="60" y="83" textAnchor="middle" fontSize="16" fontWeight="800" fill="#eaf6fb" fontFamily="Montserrat, sans-serif">{pct}%</text>
      </svg>
    </div>
  );
}

function Snowfall() {
  return (
    <div className="lp-snow" aria-hidden="true">
      {Array.from({ length: 30 }, (_, i) => (
        <span key={i} style={{
          ["--x"]: `${(i * 41) % 100}%`,
          ["--d"]: `${10 + ((i * 7) % 9)}s`,
          ["--delay"]: `${-((i * 4) % 12)}s`,
          ["--s"]: `${2 + ((i * 3) % 4)}px`,
          ["--o"]: 0.2 + ((i % 4) * 0.14),
        }} />
      ))}
    </div>
  );
}
