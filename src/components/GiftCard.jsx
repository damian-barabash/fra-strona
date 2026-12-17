import { cardZl } from "../lib/giftcard";
import "../sections/giftcard.css";

/* The Gift Card on its template (public/assets/giftcard/card.webp — logo, signature and address are part of the
   picture). What is typed here sits in the same places as in the PDF (supabase/functions/_shared/giftcard.ts).
   Sizes are container units, so the card scales from a phone to a full screen. */
export function GiftCard({ name, amount, code, validTo, lang = "pl", className = "" }) {
  const en = lang === "en";
  const shown = (name || "").trim().toUpperCase();
  const text = shown || (en ? "FIRST AND LAST NAME" : "IMIĘ I NAZWISKO");
  const sum = cardZl(amount || 950).toUpperCase();
  // long names get smaller instead of leaving the red panel (rough letter widths of Montserrat Black, in em)
  const em = [...text].reduce((w, c) => w + (/[MW]/.test(c) ? 1.14 : /[IJ ]/.test(c) ? 0.5 : 0.84), 0);
  const size = Math.min(2.6, 39 / em);
  return (
    <div className={`gc ${className}`}>
      <img className="gc__bg" src="/assets/giftcard/card.webp" srcSet="/assets/giftcard/card@900.webp 900w, /assets/giftcard/card.webp 1800w"
        sizes="(max-width: 900px) 120vw, 65vw" alt="" draggable="false" width="1800" height="850" />
      <div className="gc__txt">
        <b className="gc__t">GIFT CARD</b>
        <span className="gc__for">{en ? "FOR" : "DLA"}</span>
        <b className={`gc__name ${shown ? "" : "is-empty"}`} style={{ fontSize: `${size}cqw` }}>{text}</b>
        <b className={`gc__sum ${amount ? "" : "is-empty"}`} key={sum} style={sum.length > 8 ? { fontSize: sum.length > 9 ? "5.6cqw" : "6.2cqw" } : undefined}>{sum}</b>
        {code && <span className="gc__code">{en ? "CARD NO." : "NR KARTY"} {code}{validTo ? ` · ${en ? "VALID UNTIL" : "WAŻNA DO"} ${String(validTo).slice(0, 10).split("-").reverse().join(".")}` : ""}</span>}
      </div>
    </div>
  );
}
