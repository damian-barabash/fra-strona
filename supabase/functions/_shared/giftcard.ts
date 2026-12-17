// Gift Card (/gift-card) — a card for an AMOUNT, not for a product. After payment it becomes an "amount" code
// in discount_codes with a balance: every order takes off what it used, the rest stays on the card
// (see spend() in discounts.ts). The chosen amount is NET like every price on the site: the customer pays it + 23% VAT,
// and the balance is kept GROSS (what was paid), so 1500 zł on the card covers exactly 1500 zł net. This file: the limits and the printable card (PDF, 210 × 99 mm).
import { PDFDocument, rgb } from "npm:pdf-lib@1.17.1";
import fontkit from "npm:@pdf-lib/fontkit@1.1.1";

export const GIFT_CARD = "gift-card";                 // bookings.voucher_campaign
export const CARD_BATCH = `voucher-${GIFT_CARD}`;     // discount_codes.batch
export const CARD_MIN = 950, CARD_MAX = 100000;        // zł net — the same limits as src/lib/giftcard.js
export const isCard = (o: any) => o?.voucher_campaign === GIFT_CARD;

const SITE = (Deno.env.get("SITE_URL") ?? "https://fastlineracingacademy.pl").replace(/\/$/, "");
const ASSETS = Deno.env.get("GIFTCARD_ASSETS") ?? `${SITE}/assets/giftcard`;

/** "4500 ZŁ" / "12 500 ZŁ" — plain spaces, the card font has no narrow no-break space */
export const cardAmount = (n: unknown) => `${(Number(n) || 0).toLocaleString("pl-PL", { maximumFractionDigits: 2 }).replace(/\s/g, " ")} ZŁ`;

const cache = new Map<string, Uint8Array>();
async function asset(name: string) {
  const hit = cache.get(name); if (hit) return hit;
  const r = await fetch(`${ASSETS}/${name}`);
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  const b = new Uint8Array(await r.arrayBuffer());
  cache.set(name, b); return b;
}

type CardData = { name: string; amount: number; code: string; validTo?: string | null; lang?: string | null };
/** The card as it is drawn on the page (components/GiftCard.jsx): same template, same places. */
export async function giftCardPdf(d: CardData): Promise<Uint8Array> {
  const W = 210 * 72 / 25.4, H = 99 * 72 / 25.4;
  const [bg, f5, f9] = await Promise.all([asset("card-print.jpg"), asset("fonts/Montserrat-500.ttf"), asset("fonts/Montserrat-900.ttf")]);
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(`Gift Card ${d.code}`); pdf.setAuthor("Fastline Racing Academy");
  const [medium, black, img] = [await pdf.embedFont(f5), await pdf.embedFont(f9), await pdf.embedJpg(bg)];
  const page = pdf.addPage([W, H]);
  page.drawImage(img, { x: 0, y: 0, width: W, height: H });
  const cx = W * 0.508, max = W * 0.385;              // centre and usable width of the red panel
  // y = baseline, measured from the top as a share of the height; size = share of the width
  const line = (txt: string, font: typeof medium, size: number, y: number, room = max) => {
    let s = W * size; const w = font.widthOfTextAtSize(txt, s);
    if (w > room) s *= room / w;
    page.drawText(txt, { x: cx - font.widthOfTextAtSize(txt, s) / 2, y: H * (1 - y), size: s, font, color: rgb(1, 1, 1) });
  };
  const en = d.lang === "en";
  // a character the font does not have must not stop the whole card
  const name = [...d.name.toUpperCase()].filter((c) => black.getCharacterSet().includes(c.codePointAt(0)!)).join("").trim();
  line("GIFT CARD", black, 0.034, 0.335);
  line(en ? "FOR" : "DLA", medium, 0.0125, 0.392);
  line(name, black, 0.026, 0.462);
  line(cardAmount(d.amount), black, 0.07, 0.608, W * 0.37);
  const till = d.validTo ? ` · ${en ? "VALID UNTIL" : "WAŻNA DO"} ${String(d.validTo).slice(0, 10).split("-").reverse().join(".")}` : "";
  line(`${en ? "CARD NO." : "NR KARTY"} ${d.code}${till}`, medium, 0.0105, 0.658);
  return await pdf.save();
}

export function toBase64(b: Uint8Array) {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
