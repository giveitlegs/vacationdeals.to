import { CheerioCrawler } from "crawlee";
import type { CheerioAPI } from "cheerio";
import { storeDeal } from "../storage/deal-store";
import type { ScrapedDeal } from "@vacationdeals/shared";

const SOURCE_KEY = "timeshare-vacation-packages";
const BASE_URL = "https://www.timesharevacationpackages.com";

// ---------------------------------------------------------------------------
// TimeshareVacationPackages.com (a Westgate-run broker) lists resort "preview
// package" cards across ~16 destination index pages. Every destination uses a
// DIFFERENT set of bespoke CSS classes for its price/offer block (Orlando =
// .tvp-grid-price, Branson = .hotel-price, Gatlinburg = .tvp-package-price,
// Cabo = .cabo-package-price, Cancun = a styled 72px <span>, etc.) but a
// CONSISTENT card skeleton:
//
//   <div class="el-item ...">
//     <a class="uk-card ..." href="/<dest>/<resort-slug>">
//       <img class="el-image" ...>
//       <h3 class="el-title ...">RESORT NAME</h3>
//       <div class="el-content ..."> ...offer copy incl. ONE package price
//                                       (+ an optional "$X Visa gift card")... </div>
//     </a>
//   </div>
//
// So we parse PER CARD and are class-agnostic: for each .el-item that has both
// a title and an .el-content, take the resort name from .el-title and classify
// every "$X" figure inside .el-content as package-price vs gift-card / credit /
// fee / income (T&C) by its surrounding context, clamped at the nearest
// neighbouring "$" so a gift-card descriptor can't bleed onto the package price
// (broker-crawler lesson 2026-08-13). Only DOM-verified prices are emitted;
// "Coming Soon" cards (Las Vegas, most of Hilton Head / Myrtle Beach / Punta
// Cana / Montego Bay / Costa Rica) carry no price and yield zero deals.
// ---------------------------------------------------------------------------

export interface TvpDestination {
  url: string;
  city: string;
  state: string;
  country: string;
}

const DESTINATIONS: TvpDestination[] = [
  { url: "/orlando-timeshare-promotions", city: "Orlando", state: "FL", country: "US" },
  { url: "/las-vegas-nevada-timeshare-promotions", city: "Las Vegas", state: "NV", country: "US" },
  { url: "/branson-missouri-timeshare-promotions", city: "Branson", state: "MO", country: "US" },
  { url: "/williamsburg-virginia-timeshare-promotions", city: "Williamsburg", state: "VA", country: "US" },
  { url: "/gatlinburg-tennessee-timeshare-promotions", city: "Gatlinburg", state: "TN", country: "US" },
  { url: "/myrtle-beach-south-carolina-timeshare-promotions", city: "Myrtle Beach", state: "SC", country: "US" },
  { url: "/hilton-head-island-timeshare-promotions", city: "Hilton Head Island", state: "SC", country: "US" },
  { url: "/daytona-beach-florida-timeshare-promotions", city: "Daytona Beach", state: "FL", country: "US" },
  { url: "/cancun-all-inclusive-timeshare-promotions", city: "Cancun", state: "QR", country: "MX" },
  { url: "/cabo-san-lucas-all-inclusive-timeshare-promotions", city: "Cabo San Lucas", state: "BCS", country: "MX" },
  { url: "/islands-of-loreto-all-inclusive-timeshare-preview-packages-promotions", city: "Loreto", state: "BCS", country: "MX" },
  { url: "/puerto-vallarta-all-inclusive-timeshare-promotions", city: "Puerto Vallarta", state: "JA", country: "MX" },
  { url: "/punta-cana-dominican-republic-all-inclusive-timeshare-promotions", city: "Punta Cana", state: "La Altagracia", country: "DO" },
  { url: "/montego-bay-jamaica-all-inclusive-timeshare-promotions", city: "Montego Bay", state: "", country: "JM" },
  { url: "/aruba-all-inclusive-timeshare-promotions", city: "Oranjestad", state: "", country: "AW" },
  { url: "/costa-rica-all-inclusive-timeshare-promotions", city: "Costa Rica", state: "", country: "CR" },
];

// A card title is a DESTINATION-NAV card (the "explore other destinations" grid
// shares the .el-title.uk-card-title class) — not a resort — if it ends with a
// state/country qualifier, is a bare destination name, or has no hospitality
// keyword and is short. Belt-and-suspenders: nav cards also carry no priced
// .el-content, so they get dropped anyway when no package price is found.
const STATE_SUFFIX = /,\s*(florida|nevada|virginia|tennessee|south carolina|north carolina|missouri|hawaii|massachusetts|minnesota|arizona|maine|maryland|new york|california|texas)\s*$/i;
const COUNTRY_SUFFIX = /,\s*(mexico|dominican republic|jamaica|aruba|curacao|costa rica)\s*$|[-–]\s*(jamaica|mexico|aruba|dominican republic|riviera maya)\s*$/i;
const STANDALONE_DESTINATION = /^(costa rica|cancun|cabo|cabo san lucas|loreto|punta cana|puerto vallarta|aruba|montego bay|orlando|las vegas|branson|williamsburg|gatlinburg|hilton head|hilton head island|myrtle beach|daytona beach|historic williamsburg)$/i;
const HOSPITALITY_KEYWORDS = /\b(resort|resorts|hotel|inn|suite|suites|villa|villas|lodge|casino|spa|club|tower|place|beach club|cove|residence|condominium|condo|condos|cabins?|chalet|lakes?|crown|grand|oasis|oceanfront|courtyard|sandos|playa|riviera|krystal|palmar|palmera|finisterra|castle|bransinn|aku[\s-]?tiki|seabreeze|tropical)\b/i;

function isNavCard(title: string): boolean {
  if (STATE_SUFFIX.test(title)) return true;
  if (COUNTRY_SUFFIX.test(title)) return true;
  if (STANDALONE_DESTINATION.test(title)) return true;
  if (/^islands of\b/i.test(title)) return true;
  const words = title.split(/\s+/).filter(Boolean);
  if (words.length <= 5 && !HOSPITALITY_KEYWORDS.test(title)) return true;
  return false;
}

function cleanText(s: string): string {
  return s.replace(/ /g, " ").replace(/\s+/g, " ").trim();
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

// Context around a "$X" figure that marks it as something OTHER than the
// package price — a gift card, resort/dining credit, deposit, cancellation fee,
// T&C income threshold, etc. These must never land in `price`.
const NON_PRICE_CONTEXT =
  /gift|visa|master\s*card|mastercard|amex|credit|certificate|voucher|deposit|penalt|reschedul|refund|income|earn|\bfee\b|\bfees\b|\brack\b|retail|\bvalue\b|\bvalued\b|\bsave\b|\bsaving|annual|\bper\s*year\b|minimum|combined/i;
// Context that positively marks a figure AS the package price.
const PRICE_CONTEXT =
  /from|only|starting|per\s*(couple|family|person|night)|package|getaway|rate|\bnights?\b|\bdays?\b/i;

interface PriceResult {
  price: number;
  giftCard?: string;
}

/** Classify every "$X" in the card's offer text and return the package price. */
function extractPackagePrice(contentText: string): PriceResult {
  const text = cleanText(contentText);

  let giftCard: string | undefined;
  let giftAmount = NaN;
  const giftM =
    text.match(/\$\s*([\d,]+)\s*(?:visa|mastercard|master\s*card|amex)?\s*gift\s*(?:card|certificate)/i) ||
    text.match(/gift\s*(?:card|certificate)[^$]{0,20}\$\s*([\d,]+)/i);
  if (giftM) {
    giftAmount = parseInt(giftM[1].replace(/,/g, ""), 10);
    giftCard = `$${giftAmount} Visa gift card`;
  }

  const matches = [...text.matchAll(/\$\s*([\d,]+)/g)];
  if (!matches.length) return { price: NaN, giftCard };
  const positions = matches.map((m) => m.index ?? 0);

  type Cand = { amount: number; ctx: string; isPrice: boolean };
  const candidates: Cand[] = matches.map((m, i) => {
    const idx = m.index ?? 0;
    const end = idx + m[0].length;
    const amount = parseInt(m[1].replace(/,/g, ""), 10);
    // FORWARD descriptor only: on this site a "$X" is immediately followed by
    // what it is ("$100 Visa gift card", "$249 per couple", "$640 for 2 adults").
    // Clamp at the next "$" so a gift-card/credit descriptor can never leak onto
    // the following package price (broker-crawler lesson 2026-08-13 — the gift
    // copy sits *between* the two figures, so a backward window would misread it).
    const fwdEnd = Math.min(end + 40, i < matches.length - 1 ? positions[i + 1] : text.length);
    const ctx = text.slice(end, fwdEnd).toLowerCase();
    const isPrice = !NON_PRICE_CONTEXT.test(ctx) && amount !== giftAmount;
    return { amount, ctx, isPrice };
  });

  const priceCands = candidates.filter(
    (c) => c.isPrice && Number.isFinite(c.amount) && c.amount >= 39 && c.amount <= 9999,
  );
  if (!priceCands.length) return { price: NaN, giftCard };

  // Prefer a figure whose context explicitly reads like a package price;
  // otherwise take the first surviving figure (one per card in practice).
  const chosen = priceCands.find((c) => PRICE_CONTEXT.test(c.ctx)) ?? priceCands[0];
  return { price: chosen.amount, giftCard };
}

/** Parse "X Nights / Y Days", "X Days / Y Nights", or "N-Night". */
function parseDuration(text: string): { nights: number; days: number } {
  const t = cleanText(text);
  const nd = t.match(/(\d+)\s*nights?\s*\/\s*(\d+)\s*days?/i);
  if (nd) return { nights: parseInt(nd[1], 10), days: parseInt(nd[2], 10) };
  const dn = t.match(/(\d+)\s*days?\s*\/\s*(\d+)\s*nights?/i);
  if (dn) return { days: parseInt(dn[1], 10), nights: parseInt(dn[2], 10) };
  const n = t.match(/(\d+)[\s-]*nights?/i);
  if (n) {
    const nights = parseInt(n[1], 10);
    return { nights, days: nights + 1 };
  }
  return { nights: 3, days: 4 };
}

/** Resort name = direct text of .el-title, excluding nested star-rating divs. */
function titleText($: CheerioAPI, $title: ReturnType<CheerioAPI>): string {
  const clone = $title.clone();
  clone.children().remove();
  return cleanText(clone.text());
}

/**
 * Fallback for destinations that have NO per-resort cards, only a single
 * page-level offer banner (e.g. Williamsburg's `.williamsburg-offer`, "4 Days /
 * 3 Nights for Only $249 Per Couple ... a Select Williamsburg Hotel"). Only
 * used when the card parser finds nothing, so pages that DO have cards (Branson
 * also carries a duplicate banner) never double-count.
 */
function parseBannerDeal($: CheerioAPI, dest: TvpDestination): ScrapedDeal | null {
  const $price = $('[class*="offer-price"]')
    .filter((_, e) => $(e).closest(".el-item").length === 0)
    .first();
  if (!$price.length) return null;
  // Climb to the banner wrapper (…-offer) — but NOT the price node itself, whose
  // class (…-offer-price) also matches [class*="-offer"].
  const $banner = $price.closest('[class*="-offer"]:not([class*="offer-price"])');
  const bannerText = ($banner.length ? $banner : $price.parent()).text();
  const { price, giftCard } = extractPackagePrice(bannerText);
  if (!Number.isFinite(price) || price < 39) return null;

  const { nights, days } = parseDuration(bannerText);
  const allInclusive = /all-inclusive/i.test(dest.url);
  const inclusions = [
    allInclusive ? "All-inclusive resort accommodations" : "Resort accommodations",
  ];
  if (giftCard) inclusions.push(giftCard);

  return {
    title: `${dest.city} Vacation Package — ${days} Days / ${nights} Nights ${allInclusive ? "All-Inclusive " : ""}Timeshare Preview Package`,
    price,
    durationNights: nights,
    durationDays: days,
    city: dest.city,
    state: dest.state || undefined,
    country: dest.country || undefined,
    brandSlug: SOURCE_KEY,
    url: `${BASE_URL}${dest.url}`,
    imageUrl: undefined,
    inclusions,
    requirements: ["Must attend a timeshare/vacation-ownership preview presentation"],
    presentationMinutes: 120,
  };
}

/**
 * Pure, DB-free parser: given a loaded page and its destination, return the
 * DOM-verified ScrapedDeal rows. Exported so it can be unit/dry-run tested
 * against saved HTML without touching the database.
 */
export function parseTvpDeals($: CheerioAPI, dest: TvpDestination): ScrapedDeal[] {
  const deals: ScrapedDeal[] = [];
  const seenUrls = new Set<string>();
  const allInclusiveDest = /all-inclusive/i.test(dest.url);

  $(".el-item").each((_, el) => {
    const $item = $(el);
    const $title = $item.find(".el-title").first();
    const $content = $item.find(".el-content").first();
    if (!$title.length || !$content.length) return;

    // Skip FAQ accordion entries: they are .el-item too, with a
    // .uk-accordion-title and an answer .el-content that can quote the "$249 per
    // couple" rate — that is not a resort card.
    if ($title.hasClass("uk-accordion-title")) return;
    if ($content.closest(".uk-accordion-content").length) return;

    const resortName = titleText($, $title);
    if (!resortName || resortName.length < 3) return;
    if (/\?\s*$/.test(resortName)) return; // question title, not a resort
    if (isNavCard(resortName)) return;

    const contentText = $content.text();
    const { price, giftCard } = extractPackagePrice(contentText);
    if (!Number.isFinite(price) || price < 39) return; // no DOM-verified price

    const { nights, days } = parseDuration(contentText);
    const allInclusive = allInclusiveDest || /all[\s-]?inclusive/i.test(contentText);

    // Unique URL: the card's own resort-detail link (/<dest>/<resort-slug>) when
    // it has a 2nd path segment; else the dest index page with a #slug anchor.
    const slug = slugify(resortName);
    const href = $item.find("a[href]").first().attr("href") || "";
    let url: string;
    if (href && !href.startsWith("#")) {
      const abs = href.startsWith("http")
        ? href
        : `${BASE_URL}${href.startsWith("/") ? "" : "/"}${href}`;
      const segs = abs.replace(BASE_URL, "").split("/").filter(Boolean);
      url = segs.length >= 2 ? abs : `${BASE_URL}${dest.url}#${slug}`;
    } else {
      url = `${BASE_URL}${dest.url}#${slug}`;
    }
    // deal-store upserts match on URL — guarantee uniqueness within this run.
    if (seenUrls.has(url)) url = `${BASE_URL}${dest.url}#${slug}`;
    let dedup = url;
    let n = 2;
    while (seenUrls.has(dedup)) dedup = `${url}${url.includes("#") ? "-" : "#"}${n++}`;
    url = dedup;
    seenUrls.add(url);

    // Image: prefer <img src>, fall back to data-src / first srcset URL.
    const $img = $item.find("img").first();
    let imageUrl =
      $img.attr("src") ||
      $img.attr("data-src") ||
      ($img.attr("srcset") || $item.find("source[srcset]").first().attr("srcset") || "")
        .split(",")[0]
        ?.trim()
        .split(" ")[0];
    if (imageUrl && !imageUrl.startsWith("http")) {
      imageUrl = `${BASE_URL}${imageUrl.startsWith("/") ? "" : "/"}${imageUrl}`;
    }

    const accommodation = allInclusive
      ? "All-inclusive resort accommodations"
      : "Resort accommodations";
    const inclusions = [accommodation];
    if (giftCard) inclusions.push(giftCard);

    deals.push({
      title: `${resortName} — ${dest.city} ${allInclusive ? "All-Inclusive " : ""}Timeshare Preview Package`,
      price,
      durationNights: nights,
      durationDays: days,
      city: dest.city,
      state: dest.state || undefined,
      country: dest.country || undefined,
      brandSlug: SOURCE_KEY,
      url,
      resortName,
      imageUrl: imageUrl || undefined,
      inclusions,
      requirements: ["Must attend a timeshare/vacation-ownership preview presentation"],
      presentationMinutes: 120,
    });
  });

  // No per-resort cards? Fall back to a single page-level offer banner.
  if (deals.length === 0) {
    const banner = parseBannerDeal($, dest);
    if (banner) deals.push(banner);
  }

  return deals;
}

export async function runTimeshareVacationPackagesCrawler() {
  const crawler = new CheerioCrawler({
    maxRequestsPerCrawl: 30,
    maxRequestRetries: 2,
    requestHandlerTimeoutSecs: 30,
    // Desktop UA — the site is on Cloudflare; copy the broker preNavigationHooks
    // block so a future JS-challenge on bot UAs does not silently zero us out.
    preNavigationHooks: [
      async (_ctx, gotOptions) => {
        gotOptions.headers = {
          ...(gotOptions.headers || {}),
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          Accept:
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
        };
      },
    ],
    async requestHandler({ request, $, log }) {
      const dest = (request.userData as { dest?: TvpDestination }).dest;
      if (!dest) {
        log.warning(`No destination in userData for ${request.url}`);
        return;
      }

      const deals = parseTvpDeals($ as unknown as CheerioAPI, dest);
      if (!deals.length) {
        log.warning(`[${SOURCE_KEY}] ${dest.city}: 0 DOM-verified deals (coming soon / no price)`);
        return;
      }

      // Single awaited store per deal — the process must not exit before the
      // inserts commit (deal-store guidance).
      await Promise.all(deals.map((d) => storeDeal(d, SOURCE_KEY)));
      log.info(`[${SOURCE_KEY}] ${dest.city}: stored ${deals.length} deals`);
    },
  });

  const requests = DESTINATIONS.map((d) => ({
    url: `${BASE_URL}${d.url}`,
    userData: { dest: d },
  }));
  await crawler.run(requests);
}
