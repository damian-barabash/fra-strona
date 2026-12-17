/* Gift Card (/gift-card) — a card for an amount. Limits mirror supabase/functions/_shared/giftcard.ts
   (the server checks them again and charges exactly this amount). */
export const GC_PATH = "/gift-card";
export const GIFT_CARD = "gift-card";          // bookings.voucher_campaign
export const CARD_MIN = 950, CARD_MAX = 20000;
export const CARD_CHIPS = [950, 1500, 3000, 5000];
export const isCard = (o) => o?.voucher_campaign === GIFT_CARD;
/** "4500 zł" / "12 500 zł" */
export const cardZl = (n) => `${(Number(n) || 0).toLocaleString("pl-PL", { maximumFractionDigits: 2 })} zł`;
