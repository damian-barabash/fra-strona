/* Święta 2026 — the holiday voucher campaign: the pop-up (components/SwietaPopup.jsx), the landing
   /swieta-2026 and the configurator /swieta-2026/voucher. One switch for all of it: content `sw.on`
   ("1" = on), set in the panel → Sprzedaż → Vouchery świąteczne. While it is on, every "KUP PREZENT"
   button leads to the holiday page instead of the regular /voucher configurator.
   The server checks the same key (admin-api createGiftBooking). */

export const SW_PATH = "/swieta-2026";
export const swOn = (raw) => String(raw("sw.on")?.pl ?? "") === "1";
/** where "KUP PREZENT" goes: the holiday page while the campaign is on, otherwise the given link */
export const giftHref = (raw, fallback = "/voucher") => (swOn(raw) ? SW_PATH : fallback);

/* ---- the pop-up: once per visit (this tab's sessionStorage), then it lives minimised in the corner ---- */
const SS = "fra_sw";
export const swSeen = () => { try { return sessionStorage.getItem(SS) === "min"; } catch { return false; } };
export const swMinimise = () => { try { sessionStorage.setItem(SS, "min"); } catch { /* private mode */ } };
/* never over a purchase, the panel or the legal pages — and not on the campaign pages themselves */
const QUIET = /^\/(admin|platnosc|zakup|zakup-wyprawa|rezerwacja|rezerwacja-ice|voucher|gift-card|swieta-2026|black-week|polityka-prywatnosci|regulamin-platnosci)(\/|$)/;
export const swAllowedOn = (pathname) => !QUIET.test(pathname);
