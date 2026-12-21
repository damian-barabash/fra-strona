/* Print-ready PDF of a holiday voucher (panel → Vouchery świąteczne → „PDF do druku”).
   public/assets/swieta/print/template.pdf is the printer's sheet: 2 pages (front without text, back), trim
   220 × 101.6 mm, 2 mm bleed, crop / registration marks and colour bars, pictures at 400 dpi. Only the text is
   added here, as live vector type, laid out like components/GiftVoucher.jsx but kept ≥ 5 mm inside the trim.
   pdf-lib is loaded on click — it never reaches the visitors' bundle. */
import { PACKAGES } from "./flota";

const DIR = "/assets/swieta/print";
const MM = 72 / 25.4;
const TRIM = { x: 33, top: 320.964 };            // pt, the top left corner of the finished voucher
const CX = 47.5, MAX = 84;                       // mm: centre and width of the text column
const CAP = 0.7;                                 // Montserrat's capital height
const dmy = (s) => String(s || "").slice(0, 10).split("-").reverse().join(".");

/** the words on the voucher, from the order (the same ones the customer saw in the configurator) */
export function voucherText(b) {
  const en = b.lang === "en", g = b.voucher_target || {};
  const label = String(b.term_label || ""), parts = label.split(" · ");
  const date = label.match(/\d{2}\.\d{2}\.\d{4}/)?.[0] || "";
  const pkgWord = en ? "Package" : "Pakiet";
  let title = b.product_name || parts[0] || "", lines = [b.package_name];
  if (g.kind === "track") {
    const n = Number(g.sessions || b.sessions), pk = PACKAGES.find((p) => p.n === n);
    if (en) title = "SPORT DRIVING TRAINING ON TRACK";
    lines = [
      `${g.track === "poznan" ? "Tor Poznań" : "Tor Łódź"}${date ? ` · ${date}` : ""}`,
      `${pkgWord} ${String((en ? pk?.en : pk?.pl) || "").replace(/^pakiet\s+/i, "")} - ${n} ${en ? "sessions" : n === 3 ? "sesje" : "sesji"}`,
      g.car_id === "own" ? (en ? "Own car" : "Własne auto") : b.car_name,
    ];
  } else if (g.kind === "heels") {
    lines = [parts.slice(2).join(" · "), `${pkgWord} ${String(b.package_name || "").replace(/^pakiet\s+/i, "")}`];
  } else if (g.kind === "ice") {
    lines = [b.package_name, b.date_from ? `${en ? "from" : "od"} ${dmy(b.date_from)}` : "Kuusamo, Finlandia"];
  }
  return {
    ...(en ? { v: ["GIFT", "VOUCHER"], dla: "FOR", na: "FOR", no: "VOUCHER NO.", till: "VALID UNTIL" } : { v: ["VOUCHER", "PREZENTOWY"], dla: "DLA", na: "NA", no: "NR VOUCHERA", till: "WAŻNY DO" }),
    name: String(b.voucher_for || "").trim().toUpperCase(), title: title.toUpperCase(),
    lines: lines.filter(Boolean).map((l) => String(l).toUpperCase()),
    code: b.voucher_code, validTo: dmy(b.code_state?.valid_to || b.voucher_valid_to),
  };
}

const ascii = (s) => s.replace(/ł/g, "l").replace(/Ł/g, "L").normalize("NFD").replace(/[^\w]+/g, "_").replace(/^_+|_+$/g, "");
export const voucherFile = (b) => ["VOUCHER", b.voucher_code, ascii(String(b.voucher_for || "").toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""))].filter(Boolean).join("_") + ".pdf";

const get = async (name) => {
  const r = await fetch(`${DIR}/${name}`);
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  return r.arrayBuffer();
};

/** → { bytes, dropped } — dropped = characters of the name the font does not have (emoji and the like) */
export async function voucherPdf(b) {
  const [{ PDFDocument, rgb }, { default: fontkit }, tpl, f5, f7, f8] = await Promise.all([
    import("pdf-lib"), import("@pdf-lib/fontkit"), get("template.pdf"), get("Montserrat-500.ttf"), get("Montserrat-700.ttf"), get("Montserrat-800.ttf"),
  ]);
  const pdf = await PDFDocument.load(tpl);
  pdf.registerFontkit(fontkit);
  // subset: only the used letters go into the file
  const [medium, bold, heavy] = await Promise.all([f5, f7, f8].map((f) => pdf.embedFont(f, { subset: true })));
  const T = voucherText(b), file = voucherFile(b);
  pdf.setTitle(file.replace(/\.pdf$/, "")); pdf.setAuthor("Fastline Racing Academy");

  const has = new Set(heavy.getCharacterSet());
  const clean = (s) => [...s.normalize("NFC")].filter((c) => has.has(c.codePointAt(0))).join("").replace(/\s+/g, " ").trim();
  const dropped = [...T.name.normalize("NFC")].filter((c) => !has.has(c.codePointAt(0))).join("");
  const name = clean(T.name);
  if (!name) throw new Error("Imię na voucherze nie ma znaków, które da się wydrukować.");

  const [front, back] = pdf.getPages();
  const white = rgb(1, 1, 1), gold = rgb(1, 0.89, 0.65);
  const wide = (s, font, size) => font.widthOfTextAtSize(s, size * MM) / MM;
  // size in mm, base = mm from the top of the finished voucher to the baseline
  const put = (s, font, size, base, color = white) => {
    const fit = Math.min(size, (size * MAX) / wide(s, font, size));
    front.drawText(s, { x: TRIM.x + (CX - wide(s, font, fit) / 2) * MM, y: TRIM.top - base * MM, size: fit * MM, font, color });
  };
  // one line; if it would have to shrink below `min` → two lines, split where they are most even
  const wrap = (s, font, size, min) => {
    const words = s.split(" ");
    if (words.length < 2 || (size * MAX) / wide(s, font, size) >= min) return [s];
    const cuts = words.slice(1).map((_, i) => [words.slice(0, i + 1).join(" "), words.slice(i + 1).join(" ")]);
    const w = (c) => Math.max(...c.map((x) => wide(x, font, size)));
    return cuts.reduce((a, c) => (w(c) < w(a) ? c : a));
  };
  let y = 14;                                    // the running top edge, like the CSS column
  const block = (list, font, size, lh, gap) => {
    y += gap;
    list.forEach((s) => { put(s, font, size, y + (lh * size + CAP * size) / 2); y += lh * size; });
  };
  block(T.v, heavy, 8.9, 0.9, 0);
  block([T.dla], medium, 3.05, 1.2, 3.4);
  block(wrap(name, heavy, 6.05, 4.4), heavy, 6.05, 1.05, 1.2);
  block([T.na], medium, 3.05, 1.2, 1.5);
  block(wrap(clean(T.title), medium, 3.3, 2.9), medium, 3.3, 1.2, 1.9);

  T.lines.forEach((l, i) => put(clean(l), medium, 2.8, 89.8 - (T.lines.length - 1 - i) * 3.35));
  // two short lines: one long line would run onto the white kerb in the picture
  put(`${T.no} ${T.code}`, bold, 2.15, 93.7, gold);
  if (T.validTo) put(`${T.till} ${T.validTo}`, bold, 2.15, 96.7, gold);

  // the slug line outside the sheet, as on the printer's sample: file, page, date
  const now = new Date().toLocaleString("pl-PL", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", "  ");
  [front, back].forEach((p, i) => p.drawText(`${file}   ${i + 1}   ${now}`, { x: 71, y: 342.46, size: 6, font: medium, color: rgb(0, 0, 0) }));
  return { bytes: await pdf.save(), dropped, file };
}

export async function downloadVoucherPdf(b) {
  const { bytes, dropped, file } = await voucherPdf(b);
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: file });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return dropped;
}
