import { test, expect } from "@playwright/test";
import { visibleProducts } from "./_cms.js";
import { perTableData } from "./_tables.js";
// the cookie bar is answered up-front so it never sits over a button under test
test.beforeEach(async ({ page }) => { await perTableData(page); await page.addInitScript(() => { try { localStorage.setItem("fra_cookies", "all"); } catch {} }); });

test("the wall follows the CMS order and carries the flagship products", async ({ page, request }) => {
  const products = await visibleProducts(request);
  await page.goto("/produkty");
  await page.waitForSelector(".pp");
  const titles = await page.locator(".pp__title").allInnerTexts();
  expect(titles).toEqual(products.map((p) => p.title_pl));
  const all = titles.join(" | ");
  for (const must of ["HEELS", "DRIVER 2 RACER", "MONACO", "ICE DRIVING"]) expect(all).toContain(must);
});

test("Laponia page renders in the ice theme with hero video and CMS packages", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

  await page.goto("/produkty/ice-driving-laponia");
  await page.waitForSelector(".lp-hero__logo", { timeout: 10000 });

  await expect(page.locator(".lp-hero__logo")).toBeVisible();           // icy wordmark replaces the headline
  await expect(page.locator("h1.sr-only")).toContainText("ICE DRIVING EXPERIENCE");
  await expect(page.locator(".lp-hero__vid")).toBeVisible();            // editable hero video
  await expect(page.locator(".lp-hero__dates .lp-frost-chip")).toContainText("2027");
  await expect(page.locator(".lp-pkg")).toHaveCount(2);                 // from ice_packages
  await expect(page.locator(".lp-pkg__price").first()).toContainText("€");
  expect(await page.locator(".lp-gal").count()).toBeGreaterThan(2);

  const scrollX = await page.evaluate(() => { window.scrollTo(400, 0); return window.scrollX; });
  expect(scrollX).toBe(0);
  expect(errors, errors.join("\n")).toHaveLength(0);
});

test("ice configurator: package → date inside the season window → product card → details → payment", async ({ page }) => {
  await page.goto("/produkty/ice-driving-laponia");
  await page.waitForSelector(".lp-pkg__btn");
  await page.locator(".lp-pkg__btn").first().click();   // 2-day package
  await expect(page).toHaveURL(/\/rezerwacja-ice\?pkg=/);

  // the package is preset, so we start on the date step (no car choice for the ice programme)
  await expect(page.locator(".ri-step.on")).toContainText("TERMIN");
  await expect(page.locator(".ri-chips")).toContainText("5750");   // Lapland prices are gross (VAT included) everywhere
  await expect(page.locator(".ri-step", { hasText: "AUTO" })).toHaveCount(0);

  // only dates where a 2-day stay fits inside the window are selectable
  const free = page.locator(".ri-day.is-free");
  expect(await free.count()).toBeGreaterThan(10);   // 20 Feb – 10 Mar window, 2-day stays (minus sold-out days set in the panel)
  await free.nth(2).click();
  await expect(page.locator(".ri-range")).toContainText("2027");

  await page.locator(".ri-foot .lp-btn").click();       // → PRODUKT (the shop-style card)
  await expect(page.locator(".ri-step.on")).toContainText("PRODUKT");
  await expect(page.locator(".pcard-x__price b")).toContainText("5750,00 €");   // the gross on the card = the CMS price
  await expect(page.locator(".pcard-x__vat")).toContainText("4674,8");                // net derived from it (5750 / 1.23)
  await expect(page.locator(".pcard-x__price .pcard-x__vat")).toContainText("PLN");   // "≈ … zł do zapłaty w PLN" sits on the VAT line now
  await page.locator(".pcard-x__btn").click();          // ZAMAWIAM → DANE
  await expect(page.locator(".ri-step.on")).toContainText("DANE");
  await page.fill('.ri-field:has(span:text-is("Imię i nazwisko")) input', "Playwright Ice");
  await page.fill('.ri-field:has(span:text-is("Telefon")) input', "+48 500 100 200");
  await page.fill('.ri-field input[type=email]', "pw-ice@example.com");
  await expect(page.locator(".ri-foot__sum b")).toContainText("5750");
});

test("gallery photos open fullscreen (products + cars)", async ({ page }) => {
  await page.goto("/produkty/stage-1");
  await page.waitForSelector(".pd-gal");
  await page.locator(".pd-gal").first().click();
  await expect(page.locator(".lbx__img")).toBeVisible();
  await expect(page.locator(".lbx__count")).toContainText("1 /");
  await page.locator(".lbx__nav--next").click();
  await expect(page.locator(".lbx__count")).toContainText("2 /");
  await page.keyboard.press("Escape");
  await expect(page.locator(".lbx")).toHaveCount(0);

  // fleet thumbnails on the home page
  await page.goto("/");
  await page.waitForSelector(".fleet__thumb");
  await page.locator(".fleet__thumb").first().hover();
  await page.locator(".fleet__zoom").first().click();
  await expect(page.locator(".lbx__img")).toBeVisible();
  await page.locator(".lbx__x").click();
  await expect(page.locator(".lbx")).toHaveCount(0);
});

test("sold-out days (panel) are red on the product page and blocked in the configurator", async ({ page }) => {
  // mock the season row — the live table is not touched
  await page.route("**/rest/v1/ice_windows*", async (route) => {
    const res = await route.fetch();
    const rows = await res.json();
    rows.forEach((r) => { r.sold_out = ["2027-02-24", "2027-03-03"]; });
    await route.fulfill({ response: res, json: rows });
  });
  await page.goto("/produkty/ice-driving-laponia");
  await page.waitForSelector(".lp-avail .ri-day.is-sold");
  await expect(page.locator(".lp-avail .ri-day.is-sold")).toHaveCount(2);
  await expect(page.locator(".lp-avail button")).toHaveCount(0);   // preview only

  await page.locator(".lp-pkg__btn").first().click();                // 2-day package
  await page.waitForSelector(".ri-cal .ri-day.is-sold");
  await expect(page.locator(".ri-day.is-sold[disabled]")).toHaveCount(2);
  // 23 Feb and 2 Mar would run into a sold-out day; 10 Mar leaves the window
  for (const d of ["23", "2", "10"]) await expect(page.locator(".ri-day.is-nofit", { hasText: new RegExp(`^${d}$`) }).first()).toBeDisabled();
  await expect(page.locator(".ri-legend")).toContainText("WYPRZEDANE");
});
