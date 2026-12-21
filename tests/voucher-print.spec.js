import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";

/* panel → Vouchery świąteczne → „PDF do druku”: the printer's sheet (admin-api list mocked, nothing is saved) */
const row = (number, o) => ({ id: `00000000-0000-4000-8000-0000000000${number}`, number, status: "paid", lang: "pl", voucher_campaign: "swieta-2026", full_name: "Kasia Test", email: "k@example.com", amount_pln: 2029.5, voucher_code: `FRA-MOCK-00${number}`, voucher_valid_to: "2099-12-20", created_at: "2026-12-20T22:03:00Z", delivery: "email", ...o });
const ROWS = [
  row(36, { voucher_for: "Wojtka", product_name: "SZKOLENIE JAZDY SPORTOWEJ NA TORZE", package_name: "EXPERIENCE — 3 sesje", car_name: "Własne auto", sessions: 3, term_label: "Szkolenie jazdy sportowej na torze · Własne auto · Pakiet EXPERIENCE — 3 sesje · Tor Łódź", voucher_target: { kind: "track", car_id: "own", sessions: 3, track: "lodz" }, delivery: "inpost", delivery_data: { locker: "GDA103M" } }),
  row(37, { voucher_for: "Małgorzaty Brzęczyszczykiewicz-Żółć 🎁", product_name: "ICE DRIVING EXPERIENCE — LAPONIA", package_name: "Pakiet 2 dni", date_from: "2027-02-27", term_label: "Ice Driving Experience — Laponia · Pakiet 2 dni · od 27.02.2027", voucher_target: { kind: "ice" } }),
  row(38, { lang: "en", voucher_for: "Юлії", car_name: "PORSCHE 911 992 CARRERA GTS", sessions: 6, term_label: "Szkolenie jazdy sportowej na torze · PORSCHE 911 992 CARRERA GTS · Pakiet SPORT — 6 sesji · Tor Poznań · 21.03.2027 11:00–16:00", voucher_target: { kind: "track", car_id: "x", sessions: 6, track: "poznan" } }),
  row(39, { status: "pending", voucher_for: "Nikogo", term_label: "Race Taxi", voucher_code: null }),
];

test("a paid holiday voucher downloads as a print-ready PDF", async ({ page, isMobile }) => {
  const alerts = [];
  page.on("dialog", (d) => { alerts.push(d.message()); d.accept(); });
  await page.addInitScript(() => { try { localStorage.setItem("fra_cookies", "all"); } catch {} });
  await page.route("**/functions/v1/admin-api", async (route) => {
    const body = JSON.parse(route.request().postData() || "{}");
    if (body.action === "gifts.list") return route.fulfill({ json: { ok: true, mode: "live", on: true, inpost_net: 0, rows: ROWS } });
    return route.continue();
  });
  await page.goto("/admin");
  await page.fill('input[placeholder="Login"]', "admin");
  await page.fill('input[placeholder="Hasło"]', "fastline2026");
  await page.locator(".adm-login__box .adm-btn--red").click();
  await expect(page.locator(".adm-side")).toBeVisible({ timeout: 8000 });
  if (isMobile) await page.locator(".adm-burger").click();
  await page.locator(".adm-nav", { hasText: /^Vouchery świąteczne/ }).click();
  const btn = page.getByRole("button", { name: "PDF do druku" });
  await expect(btn).toHaveCount(3);                         // not for the unpaid one
  if (process.env.PRINT_OUT) await page.locator(".adm-gift-table").screenshot({ path: `${process.env.PRINT_OUT}/panel-${isMobile ? "m" : "d"}.png` });

  const names = ["VOUCHER_FRA-MOCK-0036_WOJTKA.pdf", /^VOUCHER_FRA-MOCK-0037_MALGORZATY_BRZECZYSZCZYKIEWICZ_ZOLC\.pdf$/, /^VOUCHER_FRA-MOCK-0038.*\.pdf$/];
  for (let i = 0; i < 3; i++) {
    const [d] = await Promise.all([page.waitForEvent("download"), btn.nth(i).click()]);
    expect(d.suggestedFilename()).toMatch(names[i]);
    if (process.env.PRINT_OUT) await d.saveAs(`${process.env.PRINT_OUT}/out-${isMobile ? "m" : "d"}${i}.pdf`);
    const pdf = await PDFDocument.load(readFileSync(await d.path()));
    expect(pdf.getPageCount()).toBe(2);
    for (const p of pdf.getPages()) {
      const t = p.getTrimBox(), b = p.getBleedBox(), mm = (v) => (v / 72) * 25.4;
      expect(mm(t.width)).toBeCloseTo(220, 1); expect(mm(t.height)).toBeCloseTo(101.6, 1);
      expect(mm(t.x - b.x)).toBeCloseTo(2, 1);
    }
    await expect(btn.nth(i)).toBeEnabled();
  }
  expect(alerts).toHaveLength(1);                           // the emoji in the second name
  expect(alerts[0]).toContain("🎁");
});
