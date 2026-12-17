import { test, expect } from "@playwright/test";

/* /gift-card — checkout, order status and InPost are mocked: nothing is created, paid or e-mailed. */
const ID = "00000000-0000-4000-8000-0000000000c1";
async function mockApi(page, answer = { ok: true, id: ID, number: 7, paid: true }) {
  const sent = [];
  await page.addInitScript(() => { try { localStorage.setItem("fra_cookies", "all"); sessionStorage.setItem("fra_pre", "1"); } catch {} });
  await page.route("**/functions/v1/admin-api", async (route) => {
    const body = JSON.parse(route.request().postData() || "{}");
    if (body.action === "gift.info") return route.fulfill({ json: { ok: true, mode: "live", on: true, inpost_net: 0 } });
    if (body.action === "booking.createGiftCard") { sent.push(body.payload); return route.fulfill({ json: answer }); }
    if (body.action === "booking.status") return route.fulfill({ json: { ok: true, order: { id: ID, number: 7, kind: "voucher", voucher_campaign: "gift-card", status: "paid", total: 2500, total_gross: 3075, amount_pln: 3075, currency: "PLN", car_name: "Gift Card 2500 zł", voucher_for: "Łukasza", voucher_code: "FRA-MOCK-CARD", voucher_valid_to: "2027-12-17", email: "a@example.com", is_test: true, club: "existing" } } });
    return route.continue();
  });
  return sent;
}
const oneScreen = (page) => page.evaluate(() => ({ down: document.documentElement.scrollHeight - window.innerHeight, side: document.documentElement.scrollWidth - window.innerWidth }));

test("header: GIFT CARD stands right of the red buttons, further than they are from each other, and opens the page", async ({ page, isMobile }) => {
  await mockApi(page);
  await page.goto("/kontakt");
  if (isMobile) {
    await page.locator(".nav__burger").click();
    await page.locator(".mobile-menu__cta--card").click();
  } else {
    await expect(page.locator(".nav__cta--card")).toBeVisible();
    for (const width of [1280, 1440, 1740, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      const r = await page.evaluate(() => {
        const b = [...document.querySelectorAll(".nav__ctas .nav__cta")].map((e) => e.getBoundingClientRect());
        const links = document.querySelector(".nav__links").getBoundingClientRect(), right = document.querySelector(".nav__right").getBoundingClientRect(), logo = document.querySelector(".nav__logo").getBoundingClientRect();
        return { gap1: b[1].left - b[0].right, gap2: b[2].left - b[1].right, free: innerWidth - b[2].right, tops: new Set(b.map((x) => Math.round(x.top))).size, l: links.left - logo.right, m: right.left - links.right, side: document.documentElement.scrollWidth - innerWidth };
      });
      expect(r.gap2, `${width}`).toBeGreaterThan(r.gap1 + 6);
      expect(r.free, `${width}`).toBeGreaterThan(15);
      expect(r.tops).toBe(1);
      expect(Math.min(r.l, r.m), `${width}`).toBeGreaterThan(8);
      expect(r.side).toBe(0);
    }
    await page.locator(".nav__cta--card").click();
  }
  await expect(page).toHaveURL(/\/gift-card$/);
  await expect(page.locator(".gc__t")).toHaveText("GIFT CARD");
});

test("one screen, the card shows what is typed, minimum 950 zł, paid by e-mail delivery", async ({ page }) => {
  const sent = await mockApi(page);
  await page.goto("/gift-card");
  await expect(page.locator(".gcp-buy")).toBeVisible();
  expect(await oneScreen(page)).toEqual({ down: 0, side: 0 });
  await page.locator("[data-f=for]").fill("Łukasza");
  await page.locator("[data-f=sum]").fill("949");
  await expect(page.locator(".gc__name")).toHaveText("ŁUKASZA");
  await expect(page.locator(".gc__sum")).toHaveText(/^949\sZŁ$/);
  await page.locator("[data-f=name]").fill("Ania Nowak");
  await page.locator("[data-f=email]").fill("a@example.com");
  await page.locator(".gcp-buy").click();
  await expect(page.locator(".gcp-f--sum")).toHaveClass(/is-bad/);
  expect(sent).toHaveLength(0);
  await page.locator("[data-f=sum]").fill("2500");
  await expect(page.locator(".gcp-pay__sum")).toHaveText(/Do zapłaty z VAT 23%3075\szł$/);
  await page.locator(".gcp-buy").click();
  await expect(page).toHaveURL(new RegExp(`/platnosc\\?order=${ID}`));
  expect(sent[0]).toMatchObject({ amount: 2500, to_pay: 3075, voucher_for: "Łukasza", full_name: "Ania Nowak", email: "a@example.com", delivery: "email", delivery_data: null });
  await expect(page.locator(".pl-t--go")).toHaveText("GIFT CARD GOTOWA!");
  await expect(page.locator(".pl-card .gc__sum")).toHaveText(/^2500\sZŁ$/);
  await expect(page.locator(".pl-receipt")).toContainText(/3\s?075,00\szł brutto/);
  await expect(page.locator(".pl-card .gc__code")).toContainText("FRA-MOCK-CARD");
  await expect(page.locator(".pl-card .gc__code")).toContainText("17.12.2027");
});

test("the longest name and amount stay inside the red panel", async ({ page }) => {
  await mockApi(page);
  await page.goto("/gift-card");
  await page.locator("[data-f=for]").fill("WWWWWWWWW MMMMMMMMMM WWWWWWWW MMMMMMMMMM");
  await page.locator("[data-f=sum]").fill("100000");
  await page.waitForTimeout(1500);
  const r = await page.evaluate(() => { const c = document.querySelector(".gc").getBoundingClientRect(); return [".gc__name", ".gc__sum"].map((s) => { const x = document.querySelector(s).getBoundingClientRect(); return [(x.left - c.left) / c.width, (x.right - c.left) / c.width]; }); });
  for (const [a, b] of r) { expect(a).toBeGreaterThan(0.293); expect(b).toBeLessThan(0.722); }
});

test("printed card: a locker from the map and a phone are required and sent", async ({ page }) => {
  const sent = await mockApi(page, { ok: false, error: "Bramka płatności nie odpowiada" });
  await page.route("https://api-shipx-pl.easypack24.net/**", (route) => route.fulfill({ json: { count: 1, items: [{ name: "LOD01M", status: "Operating", location: { latitude: 51.76, longitude: 19.457 }, opening_hours: "24/7", address_details: { city: "Łódź", post_code: "90-001", street: "Piotrkowska", building_number: "1" } }] } }));
  await page.route("https://tile.openstreetmap.org/**", (route) => route.fulfill({ status: 200, contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64") }));
  await page.goto("/gift-card");
  await page.locator(".gcp-del button").nth(1).click();
  await page.waitForTimeout(400);
  expect(await oneScreen(page)).toEqual({ down: 0, side: 0 });
  await page.locator("[data-f=for]").fill("Łukasza");
  await page.locator("[data-f=name]").fill("Ania Nowak");
  await page.locator("[data-f=email]").fill("a@example.com");
  await page.locator(".gcp-buy").click();
  await expect(page.locator(".gcp-f--locker")).toHaveClass(/is-bad/);
  await page.locator("[data-f=locker]").click();
  await page.locator(".lk-modal input").fill("LOD01M");
  await page.locator(".lk-card__go").click();
  await expect(page.locator("[data-f=locker]")).toContainText("LOD01M");
  await page.locator("[data-f=phone]").fill("600700800");
  await page.locator(".gcp-buy").click();
  await expect(page.locator(".gcp-err")).toContainText("Bramka płatności nie odpowiada");
  expect(sent[0]).toMatchObject({ amount: 1500, to_pay: 1845, delivery: "inpost", delivery_data: { locker: "LOD01M", phone: "600700800" } });
  await expect(page.locator(".gcp-buy")).toBeEnabled();
});

test("panel: Gift Card tab shows the balance and takes off a part of it", async ({ page, isMobile }) => {
  const used = [];
  await page.addInitScript(() => { try { localStorage.setItem("fra_cookies", "all"); } catch {} });
  await page.route("**/functions/v1/admin-api", async (route) => {
    const body = JSON.parse(route.request().postData() || "{}");
    if (body.action === "gifts.list") return route.fulfill({ json: { ok: true, mode: "live", on: true, inpost_net: 0, rows: body.payload?.campaign !== "gift-card" ? [] : [{ id: ID, number: 7, status: "paid", voucher_campaign: "gift-card", voucher_for: "Łukasza", full_name: "Ania Nowak", email: "a@example.com", term_label: "Gift Card 2500 zł", amount_pln: 3075, voucher_code: "FRA-MOCK-CARD", delivery: "email", created_at: "2026-12-17T12:00:00Z", code_state: { code: "FRA-MOCK-CARD", active: true, value: 1846.23, valid_to: "2099-12-17", used_note: "#8: −1228.77 zł" } }] } });
    if (body.action === "gifts.use") { used.push(body.payload); return route.fulfill({ json: { ok: true, left: 771.23 } }); }
    return route.continue();
  });
  await page.goto("/admin");
  await page.fill('input[placeholder="Login"]', "admin");
  await page.fill('input[placeholder="Hasło"]', "fastline2026");
  await page.locator(".adm-login__box .adm-btn--red").click();
  await expect(page.locator(".adm-side")).toBeVisible({ timeout: 8000 });
  if (isMobile) await page.locator(".adm-burger").click();
  await page.locator(".adm-nav", { hasText: /^Gift Card$/ }).click();
  await expect(page.locator(".adm-gift-table")).toContainText(/zostało 1\s?501,00\szł netto/);
  page.once("dialog", (d) => d.accept("500"));
  await page.getByRole("button", { name: "Odlicz kwotę" }).first().click();
  await expect.poll(() => used.length).toBe(1);
  expect(used[0]).toMatchObject({ id: ID, amount: 615 });
});

test("slider: from 950 to 100 000 zł, round amounts, follows the typed one", async ({ page }) => {
  await mockApi(page);
  await page.goto("/gift-card");
  const range = page.locator(".gcp-range input"), sum = page.locator("[data-f=sum]");
  await range.focus();
  await page.keyboard.press("ArrowRight");
  await expect(sum).toHaveValue("1550");
  await page.keyboard.press("End");
  await expect(sum).toHaveValue("100000");
  await expect(page.locator(".gc__sum")).toHaveText(/^100\s000\sZŁ$/);
  await page.keyboard.press("ArrowLeft");
  await expect(sum).toHaveValue("99000");
  await page.keyboard.press("Home");
  await expect(sum).toHaveValue("950");
  await page.keyboard.press("ArrowRight");
  await expect(sum).toHaveValue("1000");
  await page.waitForTimeout(900);
  const b = await range.boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  const mid = Number(await sum.inputValue());
  expect(mid).toBeGreaterThan(8000); expect(mid).toBeLessThan(12000); expect(mid % 500).toBe(0);
  await sum.fill("3456");                                                 // an odd amount can be typed
  await expect(page.locator(".gc__sum")).toHaveText(/^3456\sZŁ$/);
  await expect(range).toHaveAttribute("aria-valuetext", /^3456\szł$/);
});

test("a 1500 zł card covers 1500 zł net: 501 zł net stays after a 999 zł net Race Taxi", async ({ page }) => {
  await mockApi(page);
  await page.route("**/functions/v1/admin-api", async (route) => {
    const body = JSON.parse(route.request().postData() || "{}");
    if (body.action === "discount.check") return route.fulfill({ json: { ok: true, eur_pln: 4.35, code: { code: "FRA-MOCK-CARD", kind: "amount", value_type: "amount", value: 1845, target: null, label: "", url: "", gift_card: true } } });
    return route.fallback();
  });
  await page.goto("/zakup?produkt=race-taxi&wariant=0&kod=FRA-MOCK-CARD");
  await expect(page.locator(".dsc-ticket__val").first()).toHaveText(/^1500\szł netto$/);
  await expect(page.locator(".dsc-msg--ok").first()).toContainText(/zostanie 501,00\szł netto/);
});
