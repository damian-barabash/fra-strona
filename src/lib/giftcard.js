/* Gift Card (/gift-card) — a card for an amount. Limits mirror supabase/functions/_shared/giftcard.ts
   (the server checks them again and charges exactly this amount). */
export const GC_PATH = "/gift-card";
export const GIFT_CARD = "gift-card";          // bookings.voucher_campaign
export const CARD_MIN = 950, CARD_MAX = 100000;
/* The slider is logarithmic: most cards are a few thousand zł, so the low end gets most of the track
   (the middle is about 10 000 zł). It lands on round amounts; any other one can be typed in. */
export const SLIDER = 1000;
const R = Math.log(CARD_MAX / CARD_MIN);
const clampZl = (n) => Math.min(CARD_MAX, Math.max(CARD_MIN, n));
export const cardStep = (n) => (n < 5000 ? 50 : n < 20000 ? 500 : 1000);
export const posToZl = (pos) => { const v = CARD_MIN * Math.exp((R * pos) / SLIDER), s = cardStep(v); return clampZl(Math.round(v / s) * s); };
export const zlToPos = (n) => Math.round((SLIDER * Math.log(clampZl(Number(n) || 0) / CARD_MIN)) / R);
/** one key press: the next round amount up / down */
export const nudgeZl = (n, dir) => { const v = clampZl(Number(n) || 0), s = cardStep(dir < 0 ? v - 1 : v); return clampZl((dir < 0 ? Math.ceil(v / s) - 1 : Math.floor(v / s) + 1) * s); };
export const isCard = (o) => o?.voucher_campaign === GIFT_CARD;
/** "4500 zł" / "12 500 zł" */
export const cardZl = (n) => `${(Number(n) || 0).toLocaleString("pl-PL", { maximumFractionDigits: 2 })} zł`;
