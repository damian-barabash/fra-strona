// Order fulfilment — the ONE place that marks a booking as paid and sends the e-mails.
// Used by the Tpay webhook (real payments) and by the admin (manual "mark as paid").
import { db, cfg, listOf, sendMail, shell, table, row, button, chip, zl, esc } from "./mail.ts";
import { spend } from "./discounts.ts";
import { syncToFpl } from "./fpl.ts";
import { isCard, cardAmount, giftCardPdf, toBase64 } from "./giftcard.ts";
import { BW, bwAfterPaid, sendBwMails } from "./blackweek.ts";

const SITE = (Deno.env.get("SITE_URL") ?? "https://fastlineracingacademy.pl").replace(/\/$/, "");

const KIND_LABEL: Record<string, string> = {
  track: "SZKOLENIE NA TORZE", ice: "ICE DRIVING EXPERIENCE — LAPONIA", product: "PROGRAM", trip: "WYPRAWA", voucher: "VOUCHER PREZENTOWY",
};

function voucherCode() {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const pick = (n: number) => Array.from({ length: n }, () => A[Math.floor(Math.random() * A.length)]).join("");
  return `FRA-${pick(4)}-${pick(4)}`;
}

function summaryRows(o: any) {
  const rows: string[] = [];
  rows.push(row("Numer zamówienia", `<b>#${o.number}</b>`));
  rows.push(row("Rodzaj", isCard(o) ? "GIFT CARD" : KIND_LABEL[o.kind] || o.kind));
  if (o.kind === "voucher" && o.voucher_campaign) {
    if (!isCard(o)) rows.push(row("Voucher na", esc(o.term_label || o.car_name)));
    if (o.voucher_for) rows.push(row("Dla", `<b>${esc(o.voucher_for)}</b>`));
    if (o.voucher_valid_to) rows.push(row("Ważny do", fmtDay(o.voucher_valid_to)));
    rows.push(row("Odbiór", o.delivery === "inpost" ? `Wydruk w Paczkomacie InPost <b>${esc(o.delivery_data?.locker)}</b>${o.delivery_data?.address ? ` · ${esc(o.delivery_data.address)}` : ""}` : "E-mail"));
  } else if (o.kind === "voucher") {
    rows.push(row("Voucher na", esc(o.car_name)));
    if (o.sessions) rows.push(row("Pakiet", `${o.sessions} sesji`));
    if (o.voucher_for) rows.push(row("Dla", esc(o.voucher_for)));
    if (o.voucher_message) rows.push(row("Dedykacja", esc(o.voucher_message)));
  } else {
    rows.push(row(o.kind === "track" ? "Samochód" : "Produkt", esc(o.car_name || o.product_name)));
    if (o.sessions) rows.push(row("Pakiet", `${o.sessions} sesji`));
    if (o.package_name) rows.push(row("Pakiet", esc(o.package_name)));
    if (o.persons && o.persons > 1) rows.push(row("Liczba osób", o.persons));
    if (o.term_label) rows.push(row("Termin", esc(o.term_label)));
    if (o.date_from) rows.push(row("Daty", `${o.date_from}${o.date_to && o.date_to !== o.date_from ? ` – ${o.date_to}` : ""}`));
  }
  const rate = Number(o.vat_rate ?? 0), g = o.total_gross != null ? Number(o.total_gross) : Number(o.total);
  rows.push(isCard(o) ? row("Kwota na karcie (netto)", zl2(Number(o.total))) : row("Wartość netto", zl(o.total, o.currency)));
  const fee = Number(o.delivery_fee) || 0;
  if (fee > 0) rows.push(row("Wysyłka InPost (netto)", zl2(fee)));
  if (rate > 0) rows.push(row(`VAT ${Math.round(rate * 100)}%`, zl2(round2(g - Number(o.total)), o.currency)));
  const disc = Number(o.discount_pln) || 0;
  if (disc > 0) {
    // a discount code: the full gross value, what the code took off, and what was actually charged
    rows.push(row("Wartość brutto", `${zl2(g, o.currency)}${o.currency === "EUR" ? ` (${zl2(round2(Number(o.amount_pln) + disc))} PLN)` : ""}`));
    rows.push(row("Kod rabatowy", `${esc(o.discount_code)} · <b style="color:#21b573">−${zl2(disc)}</b>`));
    rows.push(row("Do zapłaty", `<b>${zl2(o.amount_pln)}</b>${Number(o.amount_pln) ? "" : " — pokryte kodem rabatowym"}`, true));
    if (Number(o.meta?.card_left) > 0) rows.push(row("Zostało na Gift Card", `<b>${zl2(round2(o.meta.card_left / (1 + VAT_RATE)))} netto</b> — ten sam kod działa dalej`));
  } else if (fee > 0) rows.push(row("Do zapłaty brutto", `<b>${zl2(o.amount_pln)}</b>${o.currency === "EUR" ? ` (w tym ${zl2(g, "EUR")} + wysyłka)` : ""}`, true));
  else rows.push(row("Do zapłaty brutto", `<b>${zl2(g, o.currency)}</b>${o.currency === "EUR" && o.amount_pln ? ` (${zl2(o.amount_pln)} PLN)` : ""}`, true));
  if (o.tpay_title) rows.push(row("Transakcja Tpay", esc(o.tpay_title)));
  return table(rows.join(""));
}

/* every list price is NET; the customer pays GROSS */
export const VAT_RATE = 0.23;
export const round2 = (n: number) => Math.round(n * 100) / 100;
export const gross = (net: number, rate = VAT_RATE) => round2(Number(net) * (1 + rate));
export const zl2 = (n: number, currency = "PLN") => `${(Number(n) || 0).toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency === "EUR" ? "€" : "zł"}`;

const fmtDay = (d: string) => { const [y, m, dd] = String(d).slice(0, 10).split("-"); return `${dd}.${m}.${y}`; };
const isGiftTest = (o: any) => !!o?.meta?.gift_test;

/** A paid holiday voucher becomes a single-use "whole product" code — that is how it is redeemed online
 *  (the configurator presets the product, the order costs 0 zł). The panel marks it used for an offline visit. */
async function issueGiftCode(o: any) {
  const t = { ...(o.voucher_target || {}) }; delete t.label;
  const worth = isCard(o) ? { kind: "amount", value_type: "amount", value: gross(o.voucher_target.amount), target: null } : { kind: "product", value_type: "full", value: 0, target: t };
  let code = o.voucher_code as string;
  for (let i = 0; i < 6; i++) {
    const { error } = await db.from("discount_codes").insert({
      code, ...worth, active: true,
      valid_from: null, valid_to: o.voucher_valid_to, batch: o.is_test ? "voucher-test" : `voucher-${o.voucher_campaign}`,
      note: `${o.is_test ? "[TEST] " : ""}${isCard(o) ? `Gift Card ${cardAmount(o.voucher_target.amount)} netto` : "Voucher"} #${o.number} dla ${o.voucher_for || "—"}`.slice(0, 300), created_by: "voucher",
    });
    if (!error) return code;
    if (error.code !== "23505") throw new Error(error.message);
    code = voucherCode();   // the same text already exists as a code — draw again
  }
  throw new Error("could not issue a unique voucher code");
}

export async function fulfillOrder(orderId: string, paidAmount?: number, method?: string) {
  const { data: o } = await db.from("bookings").select("*").eq("id", orderId).maybeSingle();
  if (!o) throw new Error(`booking ${orderId} not found`);
  if (o.status === "paid") {
    // a repeated notification is a good moment to retry a Performance Lab sync that failed before
    if (!o.meta?.fpl?.ok && !isGiftTest(o)) await syncToFpl(o);
    return { already: true, order: o };
  }

  const patch: Record<string, unknown> = { status: "paid", paid_at: new Date().toISOString() };
  if (paidAmount != null) patch.paid_amount = paidAmount;
  if (method) patch.tpay_method = method;
  if (o.kind === "voucher" && !o.voucher_code) patch.voucher_code = voucherCode();
  if (o.voucher_campaign && !o.voucher_valid_to) {
    const d = new Date(); d.setFullYear(d.getFullYear() + 1);
    patch.voucher_valid_to = d.toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" });
  }
  // the order is paid — its discount code is spent (if another order spent it first, the team sees why)
  if (o.discount_id) {
    const s = await spend(o);
    if (!s.ok) patch.payment_error = `kod rabatowy ${o.discount_code} był już wykorzystany w innym zamówieniu${s.left != null ? " (na Gift Card było mniej, niż odliczono)" : ""}`;
    if (s.left != null) patch.meta = { ...(o.meta || {}), card_left: s.left };
  }
  let { data: upd, error } = await db.from("bookings").update(patch).eq("id", o.id).select("*").single();
  if (error) throw new Error(error.message);
  if (upd.voucher_campaign) {
    try {
      const code = await issueGiftCode(upd);
      if (code !== upd.voucher_code) ({ data: upd } = await db.from("bookings").update({ voucher_code: code }).eq("id", o.id).select("*").single());
    } catch (e) {
      console.error("gift code", e);
      await db.from("bookings").update({ payment_error: `kod vouchera: ${String(e).slice(0, 200)}` }).eq("id", o.id);
    }
  }

  // Black Week: Race Taxi gets its second voucher code (the other gifts are handed over by the team)
  if (upd.promo === BW) {
    try { upd = await bwAfterPaid(upd); } catch (e) {
      console.error("black week", e);
      await db.from("bookings").update({ payment_error: `black week: ${String(e).slice(0, 200)}` }).eq("id", o.id);
    }
  }

  // Performance Lab: account (or match by e-mail / phone), payment, Race Litres, training — best-effort
  // (a test voucher from the holiday page and what is booked with it never leave the shop)
  if (!isGiftTest(upd)) await syncToFpl(upd);

  // e-mails are best-effort: a failure never un-pays the order (the admin can resend)
  try {
    await sendOrderMails(upd);
    await db.from("bookings").update({ mail_sent: true }).eq("id", o.id);
  } catch (e) {
    console.error("order mails failed", e);
    await db.from("bookings").update({ mail_sent: false, payment_error: `mail: ${String(e).slice(0, 200)}` }).eq("id", o.id);
  }
  return { already: false, order: upd };
}

/* faktura VAT na firmę — the team issues it by hand, the customer sees which details it will carry */
const fmtNip = (n: string) => (n && n.length === 10 ? `${n.slice(0, 3)}-${n.slice(3, 6)}-${n.slice(6, 8)}-${n.slice(8)}` : n || "");
function invoiceBox(inv: any, staff: boolean) {
  if (!inv?.nip) return "";
  const lines = `<b>${esc(inv.company)}</b><br>NIP: ${esc(fmtNip(inv.nip))}<br>${esc(inv.street)}, ${esc(inv.postal)} ${esc(inv.city)}`;
  return `<div style="margin:18px 0;padding:16px 18px;background:#f6f7f8;border-left:4px solid #e30613">
    <div style="color:#e30613;font-size:10px;letter-spacing:2px;font-weight:bold">${staff ? "KLIENT PROSI O FAKTURĘ VAT" : "FAKTURA VAT NA DANE"}</div>
    <div style="font-size:14px;line-height:1.7;margin-top:6px">${lines}</div>
    ${staff ? "" : `<div style="color:#6c7075;font-size:12px;margin-top:6px">Fakturę wyślemy osobno na ten adres e-mail.</div>`}
  </div>`;
}

const PLACEHOLDER = `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/media/swieta/voucher-placeholder.jpg`;

/* holiday voucher: festive e-mail with the code, how to redeem it and the voucher picture
   (for now the same placeholder picture for everyone — the personalised PDF comes later) */
async function sendGiftMails(o: any) {
  const details = summaryRows(o);
  const T = o.is_test ? "[TEST] " : "";
  const heels = o.voucher_target?.kind === "heels";   // Heels on the Track: booked by phone only
  const link = heels ? `${SITE}/kontakt` : `${SITE}/rezerwacja?kod=${encodeURIComponent(o.voucher_code)}`;
  const gold = "#d4a63a";
  let body = `<p>Cześć ${esc((o.full_name || "").split(" ")[0])}!</p>
    <p>Prezent gotowy 🎄 Dziękujemy — voucher Fastline Racing Academy dla <b>${esc(o.voucher_for)}</b> jest opłacony i czeka w załączniku.</p>
    <div style="margin:22px 0;background:#9e0a14;background-image:linear-gradient(135deg,#c4101c,#7d0710);color:#fff;text-align:center;border-top:4px solid ${gold};border-bottom:4px solid ${gold}">
      <img src="${PLACEHOLDER}" alt="Voucher prezentowy Fastline Racing Academy" width="100%" style="display:block;width:100%;max-width:620px;height:auto;border:0">
      <div style="padding:20px 18px 22px">
        <div style="color:${gold};font-size:10px;letter-spacing:3px;font-weight:bold">KOD VOUCHERA</div>
        <div style="font-size:32px;font-weight:800;letter-spacing:4px;margin-top:8px">${esc(o.voucher_code)}</div>
        <div style="font-size:13px;margin-top:8px;opacity:.85">${esc(o.term_label || o.car_name)}</div>
        <div style="font-size:12px;margin-top:6px;color:#ffd9a0">ważny do ${o.voucher_valid_to ? fmtDay(o.voucher_valid_to) : "12 miesięcy od zakupu"}</div>
      </div>
    </div>
    <p style="margin:0 0 6px"><b>Jak wykorzystać voucher?</b></p>
    ${heels ? `<p style="margin:0 0 16px;line-height:1.7">Zadzwoń lub napisz do nas, podaj kod, a zapiszemy obdarowaną osobę na wybraną edycję <b>Heels on the Track</b>.</p>` : `<ol style="margin:0 0 16px;padding-left:20px;line-height:1.7">
      <li><b>Online</b> — wpisz kod w polu „Mam kod” w konfiguratorze na stronie i wybierz termin (za 0 zł).</li>
      <li><b>U nas</b> — zadzwoń lub napisz, podaj kod, a my zarezerwujemy termin.</li>
    </ol>`}`;
  if (o.delivery === "inpost") body += `<p style="background:#fff7e6;border-left:4px solid ${gold};padding:12px 14px;font-size:14px">📦 Drukowany voucher w eleganckim pudełku prezentowym wyślemy do Paczkomatu InPost <b>${esc(o.delivery_data?.locker)}</b>${o.delivery_data?.address ? ` (${esc(o.delivery_data.address)})` : ""}. Dostaniesz SMS od InPost, gdy przesyłka będzie gotowa do odbioru.</p>`;
  body += details + invoiceBox(o.invoice, false);
  body += `<p style="font-size:13px;color:#6c7075">Pytania? Łukasz: <a href="tel:+48603102665" style="color:#e30613">+48 603 102 665</a> · <a href="mailto:racingacademy@fastline.pl" style="color:#e30613">racingacademy@fastline.pl</a></p>`;
  body += button(link, heels ? "Skontaktuj się z nami" : "Wykorzystaj voucher online");
  if (o.is_test) body = `<p>${chip("TEST — bez płatności")}</p>` + body;
  const att = [{ filename: `Voucher_FRA_${o.voucher_code}.jpg`, path: PLACEHOLDER }];
  const c = await sendMail(o.email, `${T}🎁 Twój voucher świąteczny ${o.voucher_code} — Fastline Racing Academy`,
    shell("Voucher gotowy — wesołych świąt!", body, { eyebrow: "FASTLINE RACING ACADEMY · ŚWIĘTA", preheader: `Voucher dla ${o.voucher_for} · kod ${o.voucher_code}` }), undefined, att);
  if (!c.ok) throw new Error(c.error);

  if (isGiftTest(o)) return;   // the test mode e-mails only the person who filled in the form
  const staff = listOf(await cfg("voucher_to", "lukasz.kazmierczak@greywolfgroup.pl"));
  const sBody = `<p>${chip("NOWY VOUCHER ŚWIĄTECZNY")} ${o.delivery === "inpost" ? chip("DO WYSŁANIA — INPOST", "#0d5a32") : ""}</p>
    ${details}${invoiceBox(o.invoice, true)}
    ${table([
      row("Klient", `<b>${esc(o.full_name)}</b>`),
      row("E-mail", `<a href="mailto:${esc(o.email)}" style="color:#e30613">${esc(o.email)}</a>`),
      row("Telefon", `<a href="tel:${esc(o.phone)}" style="color:#e30613">${esc(o.phone)}</a>`),
      ...(o.delivery === "inpost" ? [row("Paczkomat", `<b>${esc(o.delivery_data?.locker)}</b>${o.delivery_data?.address ? ` · ${esc(o.delivery_data.address)}` : ""} · ${esc(o.delivery_data?.name || o.full_name)} · ${esc(o.delivery_data?.phone || o.phone)}`)] : []),
      row("Kod", `<b>${esc(o.voucher_code)}</b>`),
    ].join(""))}
    ${button(`${SITE}/admin`, "Vouchery świąteczne w panelu")}`;
  await sendMail(staff, `${T}Voucher świąteczny #${o.number} — ${o.voucher_for} — ${o.full_name}${o.delivery === "inpost" ? " — DO WYSŁANIA" : ""}${o.invoice?.nip ? " — FAKTURA" : ""}`,
    shell(`Voucher #${o.number}`, sBody, { eyebrow: "PANEL SPRZEDAŻY" }), o.email);
}

/* Gift Card: the customer gets the card itself as a PDF (name, amount, number), the team the same file to print */
async function sendCardMails(o: any) {
  const details = summaryRows(o), amount = cardAmount(o.voucher_target?.amount ?? o.total), en = o.lang === "en";
  const T = o.is_test ? "[TEST] " : "";
  const till = o.voucher_valid_to ? fmtDay(o.voucher_valid_to) : "";
  // without the PDF the e-mail still goes out: the number is what counts; the order shows what went wrong
  let att: { filename: string; content: string }[] = [], pdfErr = "";
  try { att = [{ filename: `GiftCard_FRA_${o.voucher_code}.pdf`, content: toBase64(await giftCardPdf({ name: o.voucher_for || "", amount: Number(o.voucher_target?.amount ?? o.total), code: o.voucher_code, validTo: o.voucher_valid_to, lang: o.lang })) }]; }
  catch (e) { pdfErr = String(e).slice(0, 200); console.error("gift card pdf", e); }
  const X = en ? {
    hi: "Hi", lead: `the Gift Card for <b>${esc(o.voucher_for)}</b> is ready${att.length ? " — you will find it attached as a PDF, ready to print or forward" : ""}.`, for: "FOR", no: "CARD NO.", till: "valid until", how: "How to use it?",
    online: "<b>Online</b> — pick a training or another product on our site and enter the card number in the “discount code” field.", phone: "<b>With us</b> — call or write, give the number and we will book the date.",
    rest: "Anything you do not use stays on the card — the same number works until the balance runs out. The amount is net, like the prices on our site; VAT is already paid.", btn: "Choose a drive", ship: "We will send the printed card to InPost locker", q: "Questions?", subj: "Your Gift Card", title: "Your Gift Card is ready",
  } : {
    hi: "Cześć", lead: `Gift Card dla <b>${esc(o.voucher_for)}</b> jest gotowa${att.length ? " — znajdziesz ją w załączniku (PDF), gotową do wydruku albo przesłania dalej" : ""}.`, for: "DLA", no: "NR KARTY", till: "ważna do", how: "Jak z niej skorzystać?",
    online: "<b>Online</b> — wybierz szkolenie albo inny produkt na naszej stronie i wpisz numer karty w polu „Kod rabatowy”.", phone: "<b>U nas</b> — zadzwoń lub napisz, podaj numer, a my zarezerwujemy termin.",
    rest: "Niewykorzystana kwota zostaje na karcie — ten sam numer działa, aż środki się skończą. Kwota na karcie jest netto, tak jak ceny na naszej stronie, a VAT jest już opłacony.", btn: "Wybierz jazdę", ship: "Wydrukowaną kartę wyślemy do Paczkomatu InPost", q: "Pytania?", subj: "Twoja Gift Card", title: "Gift Card gotowa!",
  };
  const contact = `${X.q} Łukasz: <a href="tel:+48603102665" style="color:#e30613">+48 603 102 665</a> · <a href="mailto:racingacademy@fastline.pl" style="color:#e30613">racingacademy@fastline.pl</a>`;
  const body = `${o.is_test ? `<p>${chip("TEST")}</p>` : ""}<p>${X.hi} ${esc((o.full_name || "").split(" ")[0])}!</p><p>${X.lead}</p>
    <div style="margin:22px 0;padding:30px 18px;background:#c4000c;background-image:linear-gradient(90deg,#ff0a0a,#7a0000);color:#fff;text-align:center">
      <div style="font-size:22px;font-weight:900;letter-spacing:1px">GIFT CARD</div>
      <div style="font-size:12px;margin-top:10px">${X.for}</div>
      <div style="font-size:20px;font-weight:800;margin-top:4px;text-transform:uppercase">${esc(o.voucher_for)}</div>
      <div style="font-size:44px;line-height:1.1;font-weight:900;margin-top:10px">${amount}</div>
      <div style="font-size:11px;letter-spacing:2px;margin-top:18px">${X.no}</div>
      <div style="font-size:24px;font-weight:800;letter-spacing:3px;margin-top:4px">${esc(o.voucher_code)}</div>
      ${till ? `<div style="font-size:12px;margin-top:6px">${X.till} ${till}</div>` : ""}
    </div>
    <p style="margin:0 0 6px"><b>${X.how}</b></p><ul style="margin:0 0 14px;padding-left:20px;line-height:1.7"><li>${X.online}</li><li>${X.phone}</li></ul><p>${X.rest}</p>
    ${o.delivery === "inpost" ? `<p style="background:#f6f7f8;border-left:4px solid #e30613;padding:12px 14px;font-size:14px">${X.ship} <b>${esc(o.delivery_data?.locker)}</b>${o.delivery_data?.address ? ` (${esc(o.delivery_data.address)})` : ""}.</p>` : ""}
    ${details}<p style="font-size:13px;color:#6c7075">${contact}</p>
    ${button(`${SITE}/rezerwacja?kod=${encodeURIComponent(o.voucher_code)}`, X.btn)}`;
  const c = await sendMail(o.email, `${T}${X.subj} ${amount} — Fastline Racing Academy`, shell(X.title, body, { eyebrow: "FASTLINE RACING ACADEMY", preheader: `${amount} · ${o.voucher_code}` }), undefined, att);
  if (!c.ok) throw new Error(c.error);

  const ship = o.delivery === "inpost";
  const sBody = `<p>${chip("NOWA GIFT CARD")} ${ship ? chip("DO WYSŁANIA — INPOST", "#0d5a32") : ""}</p>${details}
    ${table([
      row("Klient", `<b>${esc(o.full_name)}</b>`), row("E-mail", `<a href="mailto:${esc(o.email)}" style="color:#e30613">${esc(o.email)}</a>`),
      ...(o.phone ? [row("Telefon", `<a href="tel:${esc(o.phone)}" style="color:#e30613">${esc(o.phone)}</a>`)] : []),
      ...(ship ? [row("Paczkomat", `<b>${esc(o.delivery_data?.locker)}</b>${o.delivery_data?.address ? ` · ${esc(o.delivery_data.address)}` : ""} · ${esc(o.delivery_data?.name || o.full_name)} · ${esc(o.delivery_data?.phone)}`)] : []),
      row("Numer karty", `<b>${esc(o.voucher_code)}</b>`),
    ].join(""))}
    ${ship && att.length ? "<p>Karta do wydruku jest w załączniku (210 × 99 mm).</p>" : ""}${button(`${SITE}/admin`, "Gift Card w panelu")}`;
  await sendMail(listOf(await cfg("voucher_to", "lukasz.kazmierczak@greywolfgroup.pl")), `${T}Gift Card #${o.number} — ${amount} — ${o.voucher_for}${ship ? " — DO WYSŁANIA" : ""}`, shell(`Gift Card #${o.number}`, sBody, { eyebrow: "PANEL SPRZEDAŻY" }), o.email, att);
  if (pdfErr) throw new Error(`gift card wysłana bez PDF — ${pdfErr}`);
}

export async function sendOrderMails(o: any) {
  if (isCard(o)) return sendCardMails(o);
  if (o.kind === "voucher" && o.voucher_campaign) return sendGiftMails(o);
  const isVoucher = o.kind === "voucher";
  const details = summaryRows(o);

  // ---- customer ----
  // Black Week: its own customer e-mail (gifts, second Race Taxi voucher) + the e-mail to Mariusz; the team mail below stays
  const bw = o.promo === BW;
  if (bw) await sendBwMails(o, { summaryRows, invoiceBox, isTest: isGiftTest(o) });
  let body = `<p>Cześć ${esc((o.full_name || "").split(" ")[0])}!</p>`;
  if (isVoucher) {
    body += `<p>Dziękujemy za zakup vouchera Fastline Racing Academy. Poniżej Twój kod — obdarowana osoba podaje go przy rezerwacji terminu na torze (telefonicznie, mailowo lub w konfiguratorze na stronie).</p>
      <div style="margin:22px 0;padding:22px;background:#0d0d0d;color:#fff;text-align:center;border-top:4px solid #e30613">
        <div style="color:#e30613;font-size:10px;letter-spacing:3px;font-weight:bold">KOD VOUCHERA</div>
        <div style="font-size:34px;font-weight:800;letter-spacing:4px;margin-top:8px">${esc(o.voucher_code)}</div>
        <div style="color:#9aa0a6;font-size:12px;margin-top:8px">ważny 12 miesięcy od daty zakupu</div>
      </div>`;
  } else {
    body += `<p>Płatność została zaksięgowana, a Twoje zamówienie jest potwierdzone. Skontaktujemy się przed terminem, żeby dopiąć szczegóły — do zobaczenia na torze!</p>`;
  }
  body += details;
  body += invoiceBox(o.invoice, false);
  body += `<p style="font-size:13px;color:#6c7075">Pytania? Łukasz: <a href="tel:+48603102665" style="color:#e30613">+48 603 102 665</a> · <a href="mailto:racingacademy@fastline.pl" style="color:#e30613">racingacademy@fastline.pl</a></p>`;
  body += button(`${SITE}/kalendarz`, isVoucher ? "Zobacz terminy na torze" : "Kalendarz szkoleń");
  const T = o.is_test ? "[TEST] " : "";   // the hidden test product — never mistaken for a real sale
  const custSubject = T + (isVoucher ? `Twój voucher ${o.voucher_code} — Fastline Racing Academy` : `Potwierdzenie zamówienia #${o.number} — Fastline Racing Academy`);
  if (!bw) {
    const c = await sendMail(o.email, custSubject, shell(isVoucher ? "Voucher gotowy!" : "Zamówienie opłacone", body, { eyebrow: "FASTLINE RACING ACADEMY", preheader: `Zamówienie #${o.number}` }));
    if (!c.ok) throw new Error(c.error);
  }

  // ---- staff ----
  if (isGiftTest(o)) return;   // booked with a TEST holiday voucher — only the customer hears about it
  const toKey = isVoucher ? "voucher_to" : "order_to";
  const staff = listOf(await cfg(toKey, "lukasz.kazmierczak@greywolfgroup.pl"));
  const bwTodo = bw ? `<div style="margin:14px 0;padding:14px 16px;background:#0b0b0c;color:#fff;border-left:4px solid #c9ccd1"><div style="font-size:10px;letter-spacing:2px;font-weight:bold;color:#c9ccd1">BLACK WEEK — PREZENT DLA KLIENTA</div><ul style="margin:8px 0 0;padding-left:18px;font-size:14px;line-height:1.6">${(o.promo_data?.gifts || []).map((g: any) => `<li>${esc(g.label)}</li>`).join("")}</ul></div>` : "";
  const sBody = `<p>${chip(o.is_test ? "ZAMÓWIENIE TESTOWE" : isVoucher ? "NOWY VOUCHER" : "NOWE ZAMÓWIENIE")}${bw ? " " + chip("BLACK WEEK", "#0b0b0c") : ""}</p>
    ${bwTodo}${details}
    ${invoiceBox(o.invoice, true)}
    ${table([
      row("Klient", `<b>${esc(o.full_name)}</b>`),
      row("E-mail", `<a href="mailto:${esc(o.email)}" style="color:#e30613">${esc(o.email)}</a>`),
      row("Telefon", `<a href="tel:${esc(o.phone)}" style="color:#e30613">${esc(o.phone)}</a>`),
      row("Uwagi", esc(o.note || "—")),
      row("Opłacono", o.paid_at ? new Date(o.paid_at).toLocaleString("pl-PL", { timeZone: "Europe/Warsaw" }) : "—"),
    ].join(""))}
    ${button(`${SITE}/admin`, "Otwórz w panelu")}`;
  await sendMail(staff, `${T}${bw ? "[BLACK WEEK] " : ""}${isVoucher ? "Voucher" : "Zamówienie"} #${o.number} — ${o.full_name} — ${zl(o.total, o.currency)}${o.invoice?.nip ? " — FAKTURA" : ""}`, shell(isVoucher ? `Voucher #${o.number}` : `Zamówienie #${o.number}`, sBody, { eyebrow: "PANEL SPRZEDAŻY" }), o.email);
}
