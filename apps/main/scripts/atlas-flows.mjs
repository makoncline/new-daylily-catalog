// @ts-nocheck -- Directly executable Node registry, contract-tested by Vitest.
import { existsSync, statSync } from "node:fs";
import path from "node:path";
const stateFor =
  (captureSpec, atlasFlowId) =>
  (id, title, description, url, urlReproducible = true) => ({
    id,
    title,
    description,
    capture: `${id}.png`,
    captureSpec,
    reproductionCommand: `pnpm main env:dev node scripts/run-atlas-flow.mjs ${atlasFlowId} --output=local/atlas/reproduce`,
    url,
    urlReproducible,
  });
const publicState = stateFor(
  "tests/atlas/public-catalog.atlas.ts",
  "public-catalog",
);
const cultivarState = stateFor(
  "tests/atlas/cultivar-search.atlas.ts",
  "cultivar-search",
);
const playgroundState = stateFor(
  "tests/atlas/playground.atlas.ts",
  "playground",
);
const importerState = stateFor(
  "tests/atlas/catalog-importer.atlas.ts",
  "catalog-importer",
);
const dashboardImporterState = stateFor(
  "tests/atlas/dashboard-catalog-importer.atlas.ts",
  "dashboard-catalog-importer",
);
const onboardingState = stateFor(
  "tests/atlas/onboarding-membership.atlas.ts",
  "onboarding-membership",
);
const dashboardHomeState = stateFor(
  "tests/atlas/dashboard-home.atlas.ts",
  "dashboard-home",
);
const listingState = stateFor(
  "tests/atlas/listing-management.atlas.ts",
  "listing-management",
);
const listingMediaState = stateFor(
  "tests/atlas/listing-media.atlas.ts",
  "listing-media",
);
const listState = stateFor(
  "tests/atlas/list-management.atlas.ts",
  "list-management",
);
const tagState = stateFor("tests/atlas/tag-printing.atlas.ts", "tag-printing");
const buyerState = stateFor(
  "tests/atlas/buyer-inquiry.atlas.ts",
  "buyer-inquiry",
);
const profileState = stateFor(
  "tests/atlas/profile-management.atlas.ts",
  "profile-management",
);
const testRef = (layer, file) => ({
  path: file,
  runner: layer === "e2e" ? "e2e" : "vitest",
  command:
    layer === "e2e"
      ? `pnpm main env:dev playwright test ${file}`
      : `pnpm main exec vitest run ${file}`,
});
const fullAppIntegrationRef = (file) => ({
  path: file,
  runner: "full-app-integration",
  command: `node apps/main/scripts/run-integration-local.mjs ${file}`,
  ...(file === "tests/integration/editor-save.integration.ts"
    ? {
        evidenceCommand: `node apps/main/scripts/run-integration-local.mjs --evidence ${file}`,
      }
    : {}),
});
export const ATLAS_FLOWS = [
  {
    id: "public-catalog",
    audience: "public",
    title: "Browse a public catalog",
    description:
      "Find a grower, search a production-sized catalog, and inspect a listing.",
    implementation: {
      entryPoints: [
        {
          label: "Profile page data",
          path: "src/app/(public)/[userSlugOrId]/_lib/public-profile-route.ts",
        },
        {
          label: "Published listing reads",
          path: "src/server/db/public-listing-read-model.ts",
        },
        {
          label: "Public profile count links",
          path: "src/app/(public)/[userSlugOrId]/_components/profile-section.tsx",
        },
        {
          label: "Public catalog section links",
          path: "src/app/(public)/[userSlugOrId]/_components/catalog-nav.tsx",
        },
        {
          label: "Catalog heading",
          path: "src/components/catalog-search-heading.tsx",
        },
        {
          label: "Search and filters",
          path: "src/components/public-catalog-search/use-catalog-search.ts",
        },
        {
          label: "Catalog search results",
          path: "src/components/public-catalog-search/public-catalog-search-content.tsx",
        },
        {
          label: "Listing grid",
          path: "src/components/public-catalog-search/public-catalog-search-table.tsx",
        },
        {
          label: "Listing card",
          path: "src/components/listing-card.tsx",
        },
        {
          label: "Listing details",
          path: "src/components/listing-display.tsx",
        },
        {
          label: "Contact and cart buttons",
          path: "src/components/catalog-contact.tsx",
        },
        {
          label: "Terms for public data and images",
          path: "src/lib/public-use-policy.ts",
        },
        {
          label: "Public terms",
          path: "src/app/(public)/terms/page.tsx",
        },
        {
          label: "Crawler access",
          path: "src/app/robots.txt/route.ts",
        },
        {
          label: "Agent guides and API discovery",
          path: "src/lib/agent-readiness.ts",
        },
        {
          label: "Public MCP tool descriptions",
          path: "src/server/mcp/read-only-mcp-tools.ts",
        },
        {
          label: "Social image rendering",
          path: "src/app/api/og/[kind]/[id]/route.tsx",
        },
        {
          label: "Cultivar share and print photos",
          path: "src/server/db/public-cultivar-social-card-read-model.ts",
        },
        {
          label: "Cultivar share and print layout",
          path: "src/components/cultivar-social-card.tsx",
        },
        {
          label: "Social photo sources",
          path: "src/lib/utils/cloudflareLoader.tsx",
        },
        {
          label: "Versioned social image URLs",
          path: "src/lib/social-card.ts",
        },
        {
          label: "Social image font and emoji assets",
          path: "src/server/social-card-assets.ts",
        },
        {
          label: "Production social image smoke test",
          path: "scripts/smoke-social-images-local.mjs",
          command:
            "pnpm main exec node scripts/smoke-social-images-local.mjs <image>",
        },
      ],
      invariants: [
        "Read public data through the replica and apply published-listing filters.",
        "Allow public crawling. Keep data and image limits and the per-page source link consistent across Terms, public pages, agent guides, API discovery and public MCP tools. Credit does not permit competing use.",
        "Keep profile data and listing cards in the first HTML response.",
        "Show the grower's description on listing cards. If it is blank, show the linked cultivar summary without repeating the name, hybridizer or year.",
        "Show the public garden name on buyer pages. For a blank name, use Daylily Catalog. Never substitute an account ID, URL slug or private name.",
        "Follow the live buyer link through listing pages, lists, and pagination without reusing older public HTML. Keep public canonical URLs unchanged. Preserve the collection preview for live For Sale and list links.",
        "Link profile counts to their sections. Both Lists links must return to the first catalog page, where list summaries are available.",
        "Keep public page navigation responsive during social image generation. Check the built container with a warm Next image optimizer.",
        "Keep source photos out of Next's fetch cache. Cache completed cards. If a cultivar photo fails, try the current registry photo and do not cache an empty preview.",
        "Use separate share images for the grower directory and the cultivar search page. Keep the individual grower, listing and cultivar cards.",
      ],
    },
    tests: {
      unit: [],
      integration: [
        testRef("integration", "tests/public-profile-route.test.ts"),
        testRef("integration", "tests/sitemap-host-selection.test.ts"),
        fullAppIntegrationRef("tests/integration/public-terms.integration.ts"),
        testRef("integration", "tests/catalog-nav.test.tsx"),
        testRef("integration", "tests/catalog-seo-listings.test.tsx"),
        testRef("integration", "tests/profile-content.test.tsx"),
        testRef("integration", "tests/catalog-search-header.test.tsx"),
        testRef("integration", "tests/public-breadcrumbs.test.tsx"),
        testRef("integration", "tests/get-public-cultivars.test.ts"),
        testRef("integration", "tests/profile-json-ld.test.ts"),
        testRef("integration", "tests/social-sharing-metadata.test.ts"),
        testRef(
          "integration",
          "tests/cultivar-social-card.integration.test.ts",
        ),
        testRef("integration", "tests/cloudflare-loader.test.ts"),
        testRef("integration", "tests/get-public-listings.test.ts"),
        testRef(
          "integration",
          "tests/public-catalog-search-persistence.test.ts",
        ),
        testRef("integration", "tests/public-catalog-search-client.test.tsx"),
        testRef("integration", "tests/public-catalog-url-state.test.ts"),
      ],
      e2e: [
        testRef("e2e", "tests/e2e/public-catalog-advanced-search.e2e.ts"),
        testRef("e2e", "tests/e2e/cultivar-page-flow.e2e.ts"),
        testRef("e2e", "tests/e2e/public-profile-first-response.e2e.ts"),
        testRef("e2e", "tests/e2e/smoke.e2e.ts"),
      ],
    },
    steps: [
      {
        title: "Find a grower",
        states: [
          publicState(
            "catalog-directory",
            "Catalog directory",
            "Public directory with realistic grower profiles and listing counts.",
            "/catalogs",
          ),
          publicState(
            "populated-catalog",
            "Populated catalog",
            "A real grower profile with navigation, lists, images, and listings.",
            "/plantfancygardens",
          ),
        ],
      },
      {
        title: "Search and filter",
        states: [
          publicState(
            "search-results",
            "Search results",
            "A buyer query narrowed to a matching listing.",
            "/rollingoaksdaylilies/search?query=Absolute%20Ripper",
          ),
          publicState(
            "advanced-filters",
            "Advanced filters",
            "The complete advanced filter surface with active sale/photo filters.",
            "/rollingoaksdaylilies/search?mode=advanced&price=true&hasPhoto=true",
          ),
          publicState(
            "no-results",
            "No results",
            "Search feedback when no listing matches the buyer query.",
            "/rollingoaksdaylilies/search?query=no-such-daylily",
          ),
        ],
      },
      {
        title: "Browse results",
        states: [
          publicState(
            "search-page-two",
            "Search page two",
            "The second page at the search table's smallest default size of 12.",
            "/rollingoaksdaylilies/search",
            false,
          ),
        ],
      },
      {
        title: "Inspect a listing",
        states: [
          publicState(
            "listing-detail",
            "Listing detail",
            "A public listing with seller actions, cultivar data, and gallery.",
            "/plantfancygardens/woodside-debutante",
          ),
          publicState(
            "listing-alternate-image",
            "Alternate listing image",
            "Listing detail after the buyer chooses another gallery thumbnail.",
            "/plantfancygardens/woodside-debutante",
            false,
          ),
          publicState(
            "listing-unavailable",
            "Unavailable listing",
            "The public not-found state for a missing or unavailable listing.",
            "/plantfancygardens/not-a-real-listing",
          ),
        ],
      },
    ],
  },
  {
    id: "cultivar-search",
    audience: "public",
    title: "Search and inspect registered cultivars",
    description:
      "Search the production-shaped cultivar registry, refine the results, and inspect a cultivar at mobile and desktop sizes.",
    implementation: {
      entryPoints: [
        {
          label: "Browser URL controls, defaults, and canonicalization",
          path: "src/app/(public)/cultivars/_lib/cultivar-search-url.ts",
        },
        {
          label:
            "Server-rendered browser controls and cultivar search share image",
          path: "src/app/(public)/cultivars/page.tsx",
        },
        {
          label: "Browser controls and history-entry result restoration",
          path: "src/app/(public)/cultivars/_components/cultivar-search-page-client.tsx",
        },
        {
          label: "Search request correlation and response headers",
          path: "src/app/api/v1/cultivars/search/route.ts",
        },
        {
          label: "Buyer availability and free grower preview",
          path: "src/app/(public)/cultivar/[cultivarNormalizedName]/_components/cultivar-summary-panel.tsx",
        },
        {
          label: "Cultivar offer sorting and its visible label",
          path: "src/app/(public)/cultivar/[cultivarNormalizedName]/_components/cultivar-offers-section.tsx",
        },
      ],
      invariants: [
        "Parse shareable controls through cultivar-search-url on the server and from the current URL on mount. Keep first repeated values, literal Booleans, and existing canonicalization.",
        "Treat Mid-Late, Late-Midseason and Midseason-Late as one bloom season in filters and results.",
        "A consumed snapshot restores only the same history entry's results, pagination, and scroll anchor. It must not replace URL controls or add result depth to shared URLs.",
        "Use one correlation ID for each search request and its logs. Return that ID on errors, but keep it off cached success responses.",
        "Keep the buyer link first when a catalog lists the flower. Show the grower preview above the image. Never link to an empty offers section.",
        "Render the current offer sort label in its trigger. Route changes must work after browser translation replaces the label text.",
      ],
    },
    tests: {
      unit: [],
      integration: [
        testRef("integration", "tests/cultivar-search-url.test.ts"),
        fullAppIntegrationRef(
          "tests/integration/cultivar-url-controls.integration.ts",
        ),
        fullAppIntegrationRef(
          "tests/integration/cultivar-offer-navigation.integration.ts",
        ),
        testRef("integration", "tests/cultivar-search-page-client.test.tsx"),
        testRef("integration", "tests/cultivar-search-route.test.ts"),
        testRef("integration", "tests/cultivar-search-facets-route.test.ts"),
        testRef("integration", "tests/cultivar-search.integration.test.ts"),
      ],
      e2e: [testRef("e2e", "tests/e2e/cultivar-page-flow.e2e.ts")],
    },
    steps: [
      {
        title: "Search the registry",
        states: [
          cultivarState(
            "cultivar-search-desktop-base",
            "Desktop cultivar browse",
            "The unfiltered initial registry batch at the iPad-width desktop size.",
            "/cultivars",
          ),
          cultivarState(
            "cultivar-search-mobile-base",
            "Mobile cultivar browse",
            "The unfiltered initial registry batch at the phone-width mobile size.",
            "/cultivars",
          ),
          cultivarState(
            "cultivar-search-desktop-results",
            "Desktop cultivar results",
            "A selective real-data search at the iPad-width desktop size.",
            "/cultivars?q=Coffee%20Frenzy",
          ),
          cultivarState(
            "cultivar-search-mobile-results",
            "Mobile cultivar results",
            "The same selective search at the phone-width mobile size.",
            "/cultivars?q=Coffee%20Frenzy",
          ),
          cultivarState(
            "cultivar-search-desktop-empty",
            "Desktop no results",
            "Clear recovery guidance for a query with no matching cultivar.",
            "/cultivars?q=no-such-daylily-cultivar",
          ),
          cultivarState(
            "cultivar-search-mobile-empty",
            "Mobile no results",
            "The no-results recovery state at the phone-width mobile size.",
            "/cultivars?q=no-such-daylily-cultivar",
          ),
        ],
      },
      {
        title: "Refine results",
        states: [
          cultivarState(
            "cultivar-search-desktop-advanced",
            "Desktop advanced cultivar filters",
            "All advanced registry controls with one realistic result.",
            "/cultivars?advanced=true&q=Coffee%20Frenzy",
          ),
          cultivarState(
            "cultivar-search-mobile-advanced",
            "Mobile advanced cultivar filters",
            "The first collapsible advanced-filter group open on mobile.",
            "/cultivars?advanced=true&q=Coffee%20Frenzy",
          ),
          cultivarState(
            "cultivar-search-desktop-filtered",
            "Desktop photo-filtered cultivars",
            "A realistic search with the visible photo filter active.",
            "/cultivars?hasCultivarPhoto=true&q=Coffee%20Frenzy",
          ),
          cultivarState(
            "cultivar-search-mobile-filtered",
            "Mobile photo-filtered cultivars",
            "The same active filter and result at the phone-width mobile size.",
            "/cultivars?hasCultivarPhoto=true&q=Coffee%20Frenzy",
          ),
        ],
      },
      {
        title: "Inspect a cultivar",
        states: [
          cultivarState(
            "cultivar-search-desktop-info-card",
            "Desktop cultivar info card",
            "The detailed registry popover opened from a search result at the iPad-width desktop size.",
            "/cultivars?q=Coffee%20Frenzy",
            false,
          ),
          cultivarState(
            "cultivar-search-mobile-info-card",
            "Mobile cultivar info card",
            "The same detailed registry popover opened from a search result at the phone-width mobile size.",
            "/cultivars?q=Coffee%20Frenzy",
            false,
          ),
          cultivarState(
            "cultivar-search-desktop-detail",
            "Desktop cultivar detail",
            "The canonical cultivar page at the iPad-width desktop size.",
            "/cultivar/coffee-frenzy",
          ),
          cultivarState(
            "cultivar-search-mobile-detail",
            "Mobile cultivar detail",
            "The canonical cultivar page at the phone-width mobile size.",
            "/cultivar/coffee-frenzy",
          ),
        ],
      },
    ],
  },
  {
    id: "playground",
    audience: "public",
    title: "Daylily Catalog Playground",
    description:
      "Build a price list. Switch to Buyer view to search the catalog and try the cart. Download a spreadsheet, print cards or publish with Pro.",
    implementation: {
      entryPoints: [
        {
          label: "Home catalog creation, buyer examples and grower pricing",
          path: "src/app/(public)/_components/home-page-client.tsx",
        },
        {
          label:
            "Catalog creation from the directory, cultivar pages and grower guides",
          path: "src/components/seller-intent-link.tsx",
        },
        {
          label: "Catalog directory",
          path: "src/app/(public)/catalogs/_components/catalogs-page-client.tsx",
        },
        {
          label: "Catalog directory share image",
          path: "src/app/(public)/catalogs/_seo/metadata.ts",
        },
        {
          label: "Free catalog workspace",
          path: "src/app/(public)/playground/page.tsx",
        },
        {
          label: "Playground link preview image and text",
          path: "src/app/(public)/playground/_seo/metadata.ts",
        },
        {
          label: "Private catalog link preview and redirect",
          path: "src/proxy.ts",
        },
        {
          label: "Shared catalog preview page",
          path: "src/app/catalog-importer/preview/page.tsx",
        },
        {
          label: "Open a shared catalog in Playground",
          path: "src/app/catalog-importer/preview/preview-screen.tsx",
        },
        {
          label: "Measure anonymous Playground and shared preview actions",
          path: "src/app/catalog-importer/preview/events.ts",
        },
        {
          label: "Validate and expire private price sheets",
          path: "src/server/catalog-importer/preview.ts",
        },
        {
          label: "Protect saved listings before replacing a Playground catalog",
          path: "src/app/catalog-importer/preview/handoff.ts",
        },
        {
          label: "Browser-only workspace and catalog changes",
          path: "src/app/(public)/playground/_components/temp-list-client.tsx",
        },
        {
          label: "Saved Playground listings and cross-tab updates",
          path: "src/app/(public)/playground/_lib/temp-list-store.ts",
        },
        {
          label: "Cultivar examples with a preview before adding",
          path: "src/app/(public)/playground/_components/playground-examples.tsx",
        },
        {
          label: "Cultivar search, duplicate feedback and unlinked additions",
          path: "src/app/(public)/playground/_components/temp-list-cultivar-search.tsx",
        },
        {
          label: "Print cards and open Catalog options to download or reset",
          path: "src/app/(public)/playground/_components/temp-list-preview.tsx",
        },
        {
          label: "View, clear or act on the selected listings",
          path: "src/components/listing-selection-toolbar.tsx",
        },
        {
          label: "Choose columns from Table options",
          path: "src/components/data-table/data-table-view-options.tsx",
        },
        {
          label: "Playground Pro offer and member import review",
          path: "src/app/(public)/playground/_components/playground-import.tsx",
        },
        {
          label: "Try a request as a buyer before publication",
          path: "src/app/(public)/playground/_components/playground-buyer-preview.tsx",
        },
        {
          label: "Edit or view a listing",
          path: "src/app/(public)/playground/_components/playground-listing.tsx",
        },
        {
          label: "Catalog heading",
          path: "src/components/catalog-search-heading.tsx",
        },
        {
          label: "Search and filters",
          path: "src/components/public-catalog-search/use-catalog-search.ts",
        },
        {
          label: "Catalog search results",
          path: "src/components/public-catalog-search/public-catalog-search-content.tsx",
        },
        {
          label: "Listing grid",
          path: "src/components/public-catalog-search/public-catalog-search-table.tsx",
        },
        {
          label: "Listing card",
          path: "src/components/listing-card.tsx",
        },
        {
          label: "Listing details",
          path: "src/components/listing-display.tsx",
        },
        {
          label: "Contact and cart buttons",
          path: "src/components/catalog-contact.tsx",
        },
        {
          label: "Cart quantity and subtotal",
          path: "src/components/cart-items.tsx",
        },
        {
          label: "Cart button",
          path: "src/components/add-to-cart-button.tsx",
        },
        {
          label: "Listing dialog",
          path: "src/components/view-listing-dialog.tsx",
        },
        {
          label: "Selection and filtered items",
          path: "src/components/listing-selection-toolbar.tsx",
        },
        {
          label: "Selected rows and view",
          path: "src/hooks/use-listing-selection.ts",
        },
        {
          label: "Offer a catalog link on request",
          path: "src/app/(public)/playground/_components/playground-share-dialog.tsx",
        },
        {
          label: "Shared Pro benefits and pricing",
          path: "src/components/pro-upgrade.tsx",
        },
        {
          label: "Identify the current Playground catalog during checkout",
          path: "src/app/(public)/playground/_lib/playground-publication.ts",
        },
        {
          label: "Review the current Playground catalog before publication",
          path: "src/app/dashboard/imports/_components/playground-publish-review.tsx",
        },
        {
          label: "Prepare Playground listings without a spreadsheet",
          path: "src/app/(public)/playground/_lib/playground-import.ts",
        },
        {
          label: "Printable cards preview and generation",
          path: "src/app/(public)/playground/_components/temp-catalog-print.tsx",
        },
        {
          label: "Playground names and cultivar matching",
          path: "src/app/(public)/playground/_lib/temp-list.ts",
        },
        {
          label: "Cultivar match requests",
          path: "src/lib/catalog-importer-match-client.ts",
        },
        {
          label: "Unfinished import storage",
          path: "src/app/(public)/playground/_lib/temp-list-review-store.ts",
        },
        {
          label: "Inline temp-list fields",
          path: "src/app/(public)/playground/_components/catalog-inline-field.tsx",
        },
        {
          label: "Local list picker",
          path: "src/app/(public)/playground/_components/catalog-list-select.tsx",
        },
        {
          label: "Shared dashboard table composition",
          path: "src/app/(public)/playground/_components/temp-list-columns.tsx",
        },
        {
          label: "Playground listing editor and local save",
          path: "src/app/(public)/playground/_components/temp-list-editor.tsx",
        },
        {
          label: "Listing name field used by Playground and the dashboard",
          path: "src/components/forms/listing-details-fields.tsx",
        },
        {
          label: "Dashboard CSV headers for list names",
          path: "src/app/dashboard/listings/_lib/dashboard-listings-export.ts",
        },
        {
          label: "Playground cultivar link panel",
          path: "src/app/(public)/playground/_components/ahs-listing-link-panel.tsx",
        },
        {
          label: "Cultivar details and image preview",
          path: "src/components/ahs-listing-display.tsx",
        },
        {
          label: "Cultivar images for search and name matching",
          path: "src/server/search/build-public-search-index.js",
        },
        {
          label: "Review matching and duplicate rules",
          path: "src/app/(public)/playground/_lib/temp-list-review.ts",
        },
        {
          label: "Editable review rows",
          path: "src/app/(public)/playground/_components/temp-list-review-rows.tsx",
        },
        {
          label: "Batch review",
          path: "src/app/(public)/playground/_components/temp-list-verify.tsx",
        },
        {
          label: "Input choices",
          path: "src/app/(public)/playground/_components/temp-list-input.tsx",
        },
        {
          label: "Recognize pasted spreadsheet cells",
          path: "src/app/(public)/playground/_lib/temp-list-sheet-source.ts",
        },
        {
          label: "Spreadsheet input",
          path: "src/app/(public)/playground/_components/temp-list-spreadsheet-input.tsx",
        },
        {
          label: "Spreadsheet rows",
          path: "src/app/(public)/playground/_lib/temp-list-spreadsheet.ts",
        },
        {
          label: "Playground price, list and column rules",
          path: "src/app/(public)/playground/_lib/temp-list-values.ts",
        },
      ],
      invariants: [
        "Every public Create your catalog link opens /playground directly. Keep buyer links, the example catalog and For growers. Track the destination without starting signup or payment.",
        "Only /temp-list redirects to /playground. Keep the workspace out of navigation and the sitemap. Mark it noindex. Editing the Playground never changes an account.",
        "Read shared links with a same-origin POST. Keep access codes out of telemetry and storage. Open directly in Playground, preserve edits on return and ask before replacing a different catalog.",
        "Issue unlisted previews for 30 days. Honor the stored expiration on existing links. Reject expired, revoked or overlong records.",
        "Count prepared actions only for confirmed guests with a current handoff marker and matching saved listings. Send only the preview ID and stage. Keep the marker for checkout.",
        "Show the same price list image on every Playground link preview. Keep catalog data and access codes out of the HTML and response headers.",
        "Read the original browser list. Save edits and unfinished reviews locally. Keep failed additions available for retry. Block writes to unreadable storage until explicit reset. Never overwrite a different tab’s newer save.",
        "Ask before replacing a review. Show added flowers right away, keep unfinished rows separate and allow the next sheet without another upload. Block checkout if the review cannot be saved.",
        "Review pasted cells as a sheet. Undo restores the text. Check names with optional dollar amounts in one step or keep the full names. Keep missing prices blank and $0 distinct. Send only chosen names to the matcher. Keep commas in names. Tell growers when pasted fan sizes will become buyer descriptions. Ask about unsupported text after a price.",
        "Reject invalid CSV quotes before replacing a saved review or matching names.",
        "Limit new additions to 5,000 rows. Match in batches of at most 250. Retry only a failed review batch, at most once on a transient failure. Preserve restored rows above the limit. Undo restores removed IDs once.",
        "Use a single Price or Sale price. Ask which price buyers should see for Retail, Wholesale, $, other price headings or multiple prices. Offer No prices.",
        "Keep Fan size in the download. Let the grower add it to descriptions only for a single column of single or double fans.",
        "Keep the first name in rows without headings. Ask before using an unlabeled amount as a price. Map the Daylily column to the cultivar name. Keep private notes off the cards and in the private note column of the download.",
        "Only exact matches link automatically. Keep sale names, donor details and extra columns. Skip repeated names on paste and exact duplicate spreadsheet rows. Keep invalid and unresolved entries for review.",
        "For a single untouched example, apply the first matching offer only if all matches have prices. Keep its ID. Leave other offers and edited flowers separate for review.",
        "Check the saved mapping and the source headers for private notes before matching or adding a saved batch. Keep the batch until the grower changes the source.",
        "Ask how to read commas in dashboard list names before checking the sheet. Keep the choice on reload. Preserve commas in Playground downloads.",
        "Let growers explicitly add a short seedling name or keep their own name after a partial search. Do not offer that choice for stale links or exact matches.",
        "Open a linked flower in Search without replacing a saved input tab or unfinished sheet. Let the grower set an optional price before adding that flower. Show the first flower added from Search. Edit its price on the listing or in Table. Keep focus on Search for later additions.",
        "Block publishing and sign-in from the catalog until the grower corrects or cancels an invalid price edit. Keep newer edits to the same cell from another tab.",
        "Keep the active editor mounted when matches arrive. Show cards first for linked flowers and on phones. Respect the saved view. Show prices on the cards. Keep Save Changes in reach.",
        "Use the cultivar summary on cards and in the table when the description is blank. Leave the editable value blank. Show only the known hybridizer and year.",
        "Keep the same bloom habits before and after publication. Include Reblooms once if the cultivar has the rebloom flag.",
        "Match public catalog images. Use the ready cultivar image first, then the current V2 image. Skip retired source images.",
        "Put the private notes warning next to Download in Catalog options only when the file contains notes. Download the full catalog with the original importer’s first six columns. Keep sale names, prices and public descriptions inside each printed card. Omit private notes. Downloads and printing never start checkout.",
        "Filter the description shown on the card. Match individual bloom habits and awards. Treat list names that differ only in case or spacing as one list.",
        "Explain skipped listings in both views. Let growers fix or remove an unavailable cultivar link in Manage.",
        "Confirm the account before updating a saved or paid draft. Keep the same project, list, unchecked choices, and stable row IDs during column review. Edit existing listings in the dashboard.",
        "Keep both fan sizes when only the price changes. Review that offer again before including it.",
        "Sign in returns to Playground even if cultivar details fail to load. Sign in, checkout and Reset must leave a separate spreadsheet draft untouched. Reset ends the review even when the grower opens the same shared link again.",
        "Let Pro members open Playground from Imports to make temporary lists. Offer Import from Playground only if this browser has listings. Use the same listing IDs and recheck links. Never send Playground cells to upload sampling.",
        "After payment show a short catalog review with Edit in Playground and Publish. Do not ask the grower to choose a source again. Check ownership, membership, duplicates and changed rows before writing each batch.",
        "Keep the free editor and downloads available while cultivar details load. Wait for those details before import.",
        "Use Manage and Buyer view from the first listing. Show the same cards, details, search and filters as a public catalog. Keep manager filters, hidden selections and unfinished input when switching views.",
        "Use one scope for Print, Buyer view and publication: checked rows first, then filtered Manage results, then all listings. Keep zero-result filters and lost selections from handing off the full catalog. Show active counts on scoped actions and offer an easy return to all listings. Keep those choices through checkout, cancellation and a return via Imports without persisting transient filters on typing. Keep named sales separate before and after publication. Download the full inventory.",
        "Keep the buyer search and cart in memory. Never include private notes, use a live cart, send a message or create a public link. Leave the real contact form on the live catalog.",
        "Offer Get my catalog link from the first listing. Only show the Pro offer and configured prices when growers ask for a link or their own photos. Upload photos on saved listings in Dashboard. Keep editor changes if the grower dismisses the offer. Save edits before leaving for checkout. Closing the offer keeps their preview and request. Offer Sign in only to guests. Keep Pro lists temporary. Put Review for my catalog after the list. Keep filtering, downloads and printing available without upgrade offers during membership checks or on a failed check.",
        "Publish with Pro verifies guests and takes free members directly to plan selection. Cancel returns to the editable Playground. Reuse the project ID on retry.",
        "Recheck membership before import. Review for my catalog must never start checkout, even after a change of account. When the membership check fails, offer to check again or return to Playground. Never start checkout on arrival. Create listings only after confirmation.",
      ],
    },
    tests: {
      unit: [],
      integration: [
        testRef("integration", "tests/seller-landing-actions.test.tsx"),
        fullAppIntegrationRef("tests/integration/grower-entry.integration.ts"),
        testRef(
          "integration",
          "tests/catalog-importer-viewer-state-route.test.ts",
        ),
        testRef("integration", "tests/safe-redirect.test.ts"),
        testRef("integration", "tests/catalog-importer-file.test.ts"),
        testRef("integration", "tests/catalog-importer.test.ts"),
        testRef("integration", "tests/temp-list.test.ts"),
        testRef("integration", "tests/temp-list-fan-size.test.ts"),
        testRef("integration", "tests/temp-list-input.test.tsx"),
        testRef("integration", "tests/temp-list-paste.test.tsx"),
        testRef("integration", "tests/playground-seedling.test.tsx"),
        testRef("integration", "tests/playground-sale-cards.test.ts"),
        testRef("integration", "tests/catalog-upload-csv.test.tsx"),
        testRef("integration", "tests/temp-list-store.test.tsx"),
        testRef("integration", "tests/playground-import.test.tsx"),
        testRef("integration", "tests/playground-inline-edit.test.tsx"),
        testRef("integration", "tests/ahs-display.test.ts"),
        testRef("integration", "tests/ahs-listing-display.test.tsx"),
        testRef("integration", "tests/build-public-search-index.test.ts"),
        testRef(
          "integration",
          "tests/public-catalog-search-table-image-priority.test.tsx",
        ),
        testRef("integration", "tests/catalog-preview-events.test.ts"),
        testRef("integration", "tests/preview-catalog-handoff.test.ts"),
        testRef("integration", "tests/preview-reference-handoff.test.ts"),
        fullAppIntegrationRef(
          "tests/integration/prepared-catalog.integration.ts",
        ),
        testRef("integration", "tests/preview-edit-privacy.test.tsx"),
        fullAppIntegrationRef(
          "tests/integration/playground-handoff.integration.ts",
        ),
        fullAppIntegrationRef(
          "tests/integration/temp-list-input.integration.ts",
        ),
      ],
      e2e: [],
    },
    steps: [
      {
        title: "Enter cultivar names",
        states: [
          playgroundState(
            "playground-input",
            "Playground input",
            "Preview a flower without saving it. Add only the flowers you choose, paste names, or upload a spreadsheet. Keep the workspace separate from the live catalog.",
            "/playground",
          ),
        ],
      },
      {
        title: "Review the names",
        states: [
          playgroundState(
            "playground-review",
            "Name review",
            "Check the matches and decide whether to keep unlinked names.",
            "/playground",
            false,
          ),
        ],
      },
      {
        title: "Preview the saved catalog",
        states: [
          playgroundState(
            "playground-catalog",
            "Saved catalog",
            "Edit linked and unlinked listings in Manage. Switch to Buyer view to try the catalog and cart.",
            "/playground",
            false,
          ),
        ],
      },
      {
        title: "Download the catalog",
        states: [
          playgroundState(
            "playground-download",
            "Spreadsheet download",
            "Download the spreadsheet and reopen it from Upload file.",
            "/playground",
            false,
          ),
        ],
      },
    ],
  },
  {
    id: "catalog-importer",
    audience: "public",
    title: "Prepare a daylily catalog spreadsheet",
    description:
      "Start from a spreadsheet, link registered cultivars, resolve catalog issues, preview the catalog, and download the prepared workbook.",
    implementation: {
      entryPoints: [
        {
          label: "Open the current review or build a preview",
          path: "src/app/(public)/catalog-importer/_components/catalog-importer-workbench.tsx",
        },
        {
          label: "Preparation and request lifetimes",
          path: "src/app/(public)/catalog-importer/_hooks/use-catalog-importer-workbench.ts",
        },
        {
          label: "Stage a public price list for the VPS",
          path: "scripts/stage-catalog-preview.mjs",
        },
        {
          label: "Browser draft persistence",
          path: "src/hooks/use-catalog-importer-session.ts",
        },
        {
          label: "Restore and migrate saved catalogs",
          path: "src/lib/catalog-importer-draft.ts",
        },
      ],
      invariants: [
        "Check the saved draft before saving, clearing, or opening Imports. Keep unsaved edits visible if another tab changed the draft. Reset in Playground never clears a spreadsheet draft.",
        "Keep manual row IDs when rows move. Distinguish worksheets and name columns when rebuilding a saved preview.",
        "Reject invalid CSV quotes before replacing a draft, matching names or sampling an upload.",
        "Keep Daylily names separate from private notes. Require review for ambiguous prices and use the corrected price in the preview and both downloads.",
        "Group old and new season 139 labels under Midseason-Late in bloom order.",
        "Cancel obsolete file, preparation, row-candidate, search, and saved-ID requests independently. Ignore their late results.",
        "Keep row inclusion, identity, issue repairs, undo, and browser drafts separate from preparation progress.",
        "Require review if the name column was mapped or labeled as private notes, even if the saved draft missed the header. Check old comma price conversions. Keep saved edits intact.",
        "Keep the saved import ID across reloads. A failed read or migration must not clear the saved catalog.",
        "Reopen a prepared review without rematching or losing undo. Clear the review when the file, rows, sheet, header, or mapping changes.",
        "Preserve edits made during saved-ID rematching and clear prepared data when the source changes.",
      ],
    },
    tests: {
      unit: [],
      integration: [
        testRef("integration", "tests/cultivar-name-match.integration.test.ts"),
        testRef("integration", "tests/cultivar-match-route.test.ts"),
        testRef("integration", "tests/catalog-importer.test.ts"),
        testRef("integration", "tests/temp-list.test.ts"),
        testRef("integration", "tests/stage-catalog-preview.test.ts"),
        testRef("integration", "tests/catalog-importer-client.test.tsx"),
        testRef("integration", "tests/catalog-importer-draft.test.ts"),
        testRef("integration", "tests/catalog-importer-preview.test.ts"),
        testRef("integration", "tests/catalog-importer-workbench.test.tsx"),
        testRef("integration", "tests/catalog-upload-csv.test.tsx"),
        testRef("integration", "tests/catalog-importer-session.test.tsx"),
        fullAppIntegrationRef(
          "tests/integration/temp-list-input.integration.ts",
        ),
      ],
      e2e: [testRef("e2e", "tests/e2e/catalog-importer.e2e.ts")],
    },
    steps: [
      {
        title: "Start from a spreadsheet",
        states: [
          importerState(
            "catalog-importer-desktop-upload",
            "Desktop catalog upload",
            "The spreadsheet starting point for catalog preparation on desktop.",
            "/catalog-importer",
          ),
          importerState(
            "catalog-importer-mobile-upload",
            "Mobile catalog upload",
            "The same upload state at phone width.",
            "/catalog-importer",
          ),
          importerState(
            "catalog-importer-desktop-mapping",
            "Desktop column mapping",
            "The source spreadsheet preview and compact field mapping before processing.",
            "/catalog-importer",
            false,
          ),
          importerState(
            "catalog-importer-desktop-manual-empty",
            "Desktop empty manual catalog",
            "The manual builder before its first listing is added.",
            "/catalog-importer",
            false,
          ),
          importerState(
            "catalog-importer-desktop-manual-linked",
            "Desktop linked manual listing",
            "Automatic cultivar search and the compact linked-cultivar row.",
            "/catalog-importer",
            false,
          ),
        ],
      },
      {
        title: "Reveal the prepared catalog",
        states: [
          importerState(
            "catalog-importer-desktop-results",
            "Desktop catalog results",
            "The personalized enrichment reveal, preparation status, and complete results workspace.",
            "/catalog-importer",
            false,
          ),
          importerState(
            "catalog-importer-mobile-results",
            "Mobile catalog results",
            "The personalized reveal and persistent preparation actions at phone width.",
            "/catalog-importer",
            false,
          ),
          importerState(
            "catalog-importer-desktop-details",
            "Cultivar details sheet",
            "A preview listing opened with the shared Daylily Database display.",
            "/catalog-importer",
            false,
          ),
        ],
      },
      {
        title: "Resolve uncertain matches",
        states: [
          importerState(
            "catalog-importer-desktop-review",
            "Desktop catalog review",
            "The source spreadsheet row and focused registered-cultivar decision workspace.",
            "/catalog-importer",
            false,
          ),
          importerState(
            "catalog-importer-mobile-review",
            "Mobile catalog review",
            "The phone-width source context and side-by-side candidate choice.",
            "/catalog-importer",
            false,
          ),
          importerState(
            "catalog-importer-desktop-review-complete",
            "Cultivar review complete",
            "The compact outcome after the final uncertain name is resolved.",
            "/catalog-importer",
            false,
          ),
        ],
      },
      {
        title: "Repair spreadsheet data",
        states: [
          importerState(
            "catalog-importer-desktop-issues",
            "Desktop spreadsheet issues",
            "Duplicate and price decisions shown in spreadsheet-shaped tables.",
            "/catalog-importer",
            false,
          ),
          importerState(
            "catalog-importer-mobile-issues",
            "Mobile spreadsheet issues",
            "The same repair work at phone width without clipped controls.",
            "/catalog-importer",
            false,
          ),
        ],
      },
      {
        title: "Preview the catalog",
        states: [
          importerState(
            "catalog-importer-desktop-preview",
            "Desktop catalog preview",
            "The customer-facing cards, full shared search panel, and collection analysis.",
            "/catalog-importer",
            false,
          ),
          importerState(
            "catalog-importer-mobile-preview",
            "Mobile catalog preview",
            "The searchable cards, advanced filters, and persistent preparation actions at phone width.",
            "/catalog-importer",
            false,
          ),
        ],
      },
      {
        title: "Download the prepared spreadsheet",
        states: [
          importerState(
            "catalog-importer-desktop-download",
            "Desktop spreadsheet download",
            "Both prepared workbook choices with their exact output boundaries.",
            "/catalog-importer",
            false,
          ),
          importerState(
            "catalog-importer-mobile-download",
            "Mobile spreadsheet download",
            "The prepared workbook choices at phone width without clipped actions.",
            "/catalog-importer",
            false,
          ),
          importerState(
            "catalog-importer-desktop-download-confirm",
            "Incomplete download confirmation",
            "The explicit remaining-work confirmation before an early download.",
            "/catalog-importer",
            false,
          ),
        ],
      },
    ],
  },
  {
    id: "dashboard-catalog-importer",
    audience: "member",
    title: "Create listings from a prepared catalog",
    description:
      "Build one browser-local import, select its eligible listings, and create new catalog listings.",
    implementation: {
      entryPoints: [
        {
          label: "Check the draft after checkout",
          path: "src/app/dashboard/imports/_components/dashboard-catalog-importer-client.tsx",
        },
        {
          label: "Prepared import view",
          path: "src/app/dashboard/imports/_components/dashboard-catalog-importer.tsx",
        },
        {
          label: "Separate offers and possible duplicates",
          path: "src/lib/catalog-import-duplicates.ts",
        },
        {
          label: "Public catalog link after import",
          path: "src/app/dashboard/_components/dashboard-public-catalog-link.tsx",
        },
        {
          label: "Import writes and refresh",
          path: "src/app/dashboard/imports/_components/use-dashboard-catalog-import.ts",
        },
        {
          label: "Catalog import events",
          path: "src/lib/analytics/posthog.ts",
        },
        {
          label: "Confirm the public name and imported listings before sharing",
          path: "src/server/catalog-importer/public-catalog.ts",
        },
        {
          label: "Refresh the local public copy after catalog writes",
          path: "src/server/db/catalog-replica.ts",
        },
        {
          label: "Import server validation",
          path: "src/server/api/routers/dashboard-db/listing.ts",
        },
      ],
      invariants: [
        "Check both the saved mapping and source headers for a private note used as a name before showing import or download actions.",
        "Keep the prepared draft and source rows across reloads and rejected writes.",
        "Check existing listings again when returning to Imports. If the check fails, keep the prepared rows and offer Retry check. Allow import only after the check succeeds.",
        "Save the owner before writing a batch. On resume, verify the account and recover the list by project. Offer exact matches only if they are outside that list.",
        "Review pairs with distinct public descriptions and prices together. Include the second offer only after Keep both. Preserve exclusions and require final confirmation.",
        "Match imported source rows before comparing editable details. Keep accepted duplicate rows distinct across batches.",
        "Start with the first 100 eligible rows. Keep grower exclusions across confirmations and reloads. Leave changed matches and unchecked rows out of Select more.",
        "Keep manual selections, including an empty selection, when editing a list name. Remove exact matches when the name is cleared.",
        "Confirm the full selection once. Save it in order with at most 100 rows per request. Stop on a failed request. Check the saved catalog after a lost response before offering another write. Retry check restores sharing only when a fresh response confirms the same owner and selected rows.",
        "Do not count a possible match as saved. Show the difference without changing the grower's current listing.",
        "Create eligible, selected rows in batches of at most 100. Block a second submission before render and until refresh finishes.",
        "Record new listings after each successful batch that creates them. Send only the import ID and counts. Record completion separately when no ready rows remain.",
        "Keep native temp-list names, prices, notes, and explicit cultivar links through import.",
        "Save up to 100 listings and their optional named list atomically. Reuse the reviewed listing ID or reject the batch if the match changed. Keep retries idempotent.",
        "Check the profile before confirming new listings. If the check fails, offer retry or import without naming. Ask for a garden name only if it is blank. Never rename a garden or infer its name from a file or list.",
        "When a reviewed match changes, refresh catalog status and focus the warning. Keep reusable rows unchecked across reloads and bulk selection until individually selected.",
        "Advance the saved list version for each import batch so incremental sync includes its membership.",
        "After a saved write, retry a failed dashboard refresh without writing the rows again.",
        "Batch public replica refreshes after successful saves. For a stale buyer link, wait briefly and compare again. Never share a stale result.",
        "After a completed Pro import creates listings, let the grower open or copy their public catalog at #listings. Use the latest catalog URL even if it changed during import review. Offer the link only when the saved profile and visible rows match the public copy. Check again without writing. Keep the link stable after the next write. Bypass the public HTML cache for this link so buyers get current inventory.",
      ],
    },
    tests: {
      unit: [],
      integration: [
        testRef("integration", "tests/db-client-singleton.test.ts"),
        testRef("integration", "tests/catalog-replica.integration.test.ts"),
        testRef("integration", "tests/dashboard-import-table.test.tsx"),
        testRef("integration", "tests/member-read-bounds.integration.test.ts"),
        testRef("integration", "tests/dashboard-catalog-importer.test.tsx"),
        testRef(
          "integration",
          "tests/dashboard-catalog-importer-client.test.tsx",
        ),
        testRef(
          "integration",
          "tests/dashboard-db-listing-entitlements.integration.test.ts",
        ),
        testRef(
          "integration",
          "tests/dashboard-import-existing-listings.test.tsx",
        ),
        testRef("integration", "tests/dashboard-import-start-over.test.tsx"),
        fullAppIntegrationRef(
          "tests/integration/dashboard-imports.integration.ts",
        ),
      ],
      e2e: [testRef("e2e", "tests/e2e/catalog-importer.e2e.ts")],
    },
    steps: [
      {
        title: "Open the shared builder",
        states: [
          dashboardImporterState(
            "dashboard-importer-start",
            "Dashboard importer start",
            "The signed-in handoff to the shared browser-local import builder.",
            "/dashboard/imports",
          ),
        ],
      },
      {
        title: "Select listings to create",
        states: [
          dashboardImporterState(
            "dashboard-importer-ready",
            "Dashboard listings ready",
            "Eligible prepared rows with only final import selection controls.",
            "/dashboard/imports",
            false,
          ),
          dashboardImporterState(
            "dashboard-importer-mobile-ready",
            "Mobile dashboard listings ready",
            "The same final selection table at phone width without page-level overflow.",
            "/dashboard/imports",
            false,
          ),
        ],
      },
      {
        title: "Explain excluded rows",
        states: [
          dashboardImporterState(
            "dashboard-importer-review",
            "Unreviewed listings excluded",
            "Rows that still need a cultivar decision are excluded and link back to the builder.",
            "/dashboard/imports",
            false,
          ),
          dashboardImporterState(
            "dashboard-importer-mobile-review",
            "Mobile unreviewed listings",
            "The same exclusion summary and builder return path at phone width.",
            "/dashboard/imports",
            false,
          ),
          dashboardImporterState(
            "dashboard-importer-issues",
            "Unresolved data excluded",
            "Rows with unresolved spreadsheet issues are excluded without repair controls.",
            "/dashboard/imports",
            false,
          ),
          dashboardImporterState(
            "dashboard-importer-mobile-issues",
            "Mobile unresolved data",
            "The same issue exclusion summary at phone width.",
            "/dashboard/imports",
            false,
          ),
          dashboardImporterState(
            "dashboard-importer-existing",
            "Existing listing skipped",
            "A prepared row already represented in the member catalog, with no create override.",
            "/dashboard/imports",
            false,
          ),
          dashboardImporterState(
            "dashboard-importer-mobile-existing",
            "Mobile existing listing",
            "The same skipped existing listing at phone width.",
            "/dashboard/imports",
            false,
          ),
        ],
      },
      {
        title: "Confirm and create",
        states: [
          dashboardImporterState(
            "dashboard-importer-confirm",
            "Create-only confirmation",
            "The exact new-listing count and create-only consequences before the write.",
            "/dashboard/imports",
            false,
          ),
          dashboardImporterState(
            "dashboard-importer-complete",
            "Catalog import complete",
            "The terminal state after retry-safe listing creation succeeds.",
            "/dashboard/imports",
            false,
          ),
        ],
      },
    ],
  },
  {
    id: "onboarding-membership",
    audience: "member",
    title: "Create a catalog and start membership",
    description:
      "Understand the grower offer, transform an existing catalog, and continue to Stripe-hosted membership checkout.",
    implementation: {
      entryPoints: [
        {
          label: "Grower offer, example catalog and Pro prices",
          path: "src/app/start-membership/page.tsx",
        },
        {
          label: "Home and membership share image",
          path: "src/app/(public)/_seo/metadata.ts",
        },
        {
          label: "Grower actions and destination events",
          path: "src/app/start-membership/_components/seller-landing-actions.tsx",
        },
        {
          label: "Public preview and membership pricing",
          path: "src/config/subscription-config.ts",
        },
        {
          label: "Importer finish membership offer",
          path: "src/app/(public)/catalog-importer/_components/catalog-importer-publish-actions.tsx",
        },
        {
          label: "Dashboard import Pro gate",
          path: "src/app/dashboard/imports/_components/dashboard-import-pro-gate.tsx",
        },
        {
          label: "Verify the account before Stripe checkout",
          path: "src/app/catalog-importer/checkout/page.tsx",
        },
        {
          label: "Allowed checkout return paths",
          path: "src/lib/catalog-importer-membership.ts",
        },
        {
          label: "Record checkout cancellation and clear the return URL",
          path: "src/hooks/use-checkout-canceled-analytics.ts",
        },
        {
          label: "Check for existing memberships before checkout",
          path: "src/server/stripe/create-subscription-checkout.ts",
        },
        {
          label: "Check Pro status before returning to the saved import",
          path: "src/app/subscribe/success/page.tsx",
        },
        {
          label: "Sign in to resume membership verification",
          path: "src/app/sign-in/page.tsx",
        },
        {
          label: "Refresh the dashboard membership after checkout",
          path: "src/app/dashboard/_components/dashboard-subscription-refresh-handler.tsx",
        },
        {
          label: "Recover existing guest payments",
          path: "src/app/catalog-importer/checkout/success/checkout-success-page-client.tsx",
        },
        {
          label: "Optional Pro feedback",
          path: "src/components/pro-membership-feedback.tsx",
        },
        {
          label: "Pro survey contract",
          path: "src/lib/analytics/pro-membership-feedback.ts",
        },
      ],
      invariants: [
        "Show free Playground access and current Pro prices. Explain that the grower selects listings in the dashboard after checkout. Keep the direct importer, sign-in and saved return paths.",
        "Use the price list preview for Home and Start Membership only. Keep example photos separate from live grower links and personal catalog share images.",
        "Offer feedback at the importer finish step, after the prepared catalog. Open it only on an explicit click. Keep downloads and checkout independent of the answer.",
        "Use the active PostHog API survey and existing SDK identity. Keep support available when feedback is unavailable.",
        "Keep previews and downloads public. Start account verification only after the paid checkout action. Continue directly to account-bound Stripe checkout or skip payment for active members.",
        "Use the saved import ID for a prepared catalog upgrade. Preserve ordinary dashboard checkout and billing recovery. Recheck membership before charging again if another tab completed checkout.",
        "Protect the Playground copy before opening payment. If Reset already removed it, stop. Cancel in one tab must not discard another tab’s checkout.",
        "Return to /catalog-importer unless checkout explicitly came from /playground. Use the saved spreadsheet source for dashboard upgrades. Never infer the editor from the import ID. Record each cancellation once and remove the checkout parameters.",
        "Refresh the member's dashboard cache on return. Send members who need a billing update to the saved import with Update billing available.",
        "After checkout, open only the matching import. Keep that destination if the member must sign in again after subscription sync. If the draft changed or is missing, offer the original tool. Let growers recheck pending memberships without another payment.",
        "If the sign-in email differs from the checkout email, let the member switch accounts and return to the same checkout without paying again.",
      ],
    },
    tests: {
      unit: [
        testRef("unit", "tests/catalog-importer-draft.test.ts"),
        testRef("unit", "tests/catalog-importer-file.test.ts"),
        testRef("unit", "tests/safe-redirect.test.ts"),
      ],
      integration: [
        testRef("integration", "tests/seller-landing-actions.test.tsx"),
        testRef("integration", "tests/subscription-config.test.ts"),
        fullAppIntegrationRef("tests/integration/grower-entry.integration.ts"),
        testRef("integration", "tests/pro-membership-feedback.test.tsx"),
        fullAppIntegrationRef(
          "tests/integration/pro-membership-feedback.integration.ts",
        ),
        testRef("integration", "tests/catalog-importer-workbench.test.tsx"),
        testRef("integration", "tests/dashboard-import-pro-gate.test.tsx"),
        testRef("integration", "tests/subscribe-success.test.tsx"),
        testRef("integration", "tests/catalog-importer-checkout-page.test.tsx"),
        testRef("integration", "tests/catalog-import-checkout-attempt.test.ts"),
        testRef(
          "integration",
          "tests/catalog-importer-checkout-router.test.ts",
        ),
        testRef("integration", "tests/checkout-success-page-client.test.tsx"),
        testRef("integration", "tests/stripe-router-generate-checkout.test.ts"),
        testRef("integration", "tests/stripe-router.integration.test.ts"),
        testRef("integration", "tests/use-pro.test.tsx"),
        fullAppIntegrationRef(
          "tests/integration/catalog-importer-checkout-provider-boundaries.integration.ts",
        ),
      ],
      e2e: [testRef("e2e", "tests/e2e/catalog-importer-onboarding.e2e.ts")],
    },
    steps: [
      {
        title: "Understand the offer",
        states: [
          onboardingState(
            "onboarding-membership-offer",
            "Membership offer",
            "Open Playground for free or check the Pro prices.",
            "/start-membership",
          ),
        ],
      },
      {
        title: "Bring a catalog",
        states: [
          onboardingState(
            "onboarding-importer-start",
            "Catalog source choices",
            "Direct importer visits still support uploads, manual entry, and the sample.",
            "/catalog-importer",
          ),
        ],
      },
      {
        title: "See the transformation",
        states: [
          onboardingState(
            "onboarding-importer-results",
            "Personalized catalog results",
            "Matched listings, reference photos, cleanup work, and the Pro publishing bridge.",
            "/catalog-importer",
            false,
          ),
        ],
      },
      {
        title: "Choose the outcome",
        states: [
          onboardingState(
            "onboarding-importer-choice",
            "Download or publish",
            "The explicit choice between free prepared files and a live Pro catalog.",
            "/catalog-importer",
            false,
          ),
        ],
      },
    ],
  },
  {
    id: "dashboard-home",
    audience: "member",
    title: "Choose the next catalog action",
    description:
      "Orient on the dashboard across setup, membership, billing, and established Pro states without multiplying partial-state permutations.",
    implementation: {
      entryPoints: [
        {
          label: "Membership action",
          path: "src/components/pro-membership-action.tsx",
        },
        {
          label: "Optional Pro feedback",
          path: "src/components/pro-membership-feedback.tsx",
        },
      ],
      invariants: [
        "Offer feedback beside checkout. Omit it during loading, for active Pro members, and for billing recovery.",
      ],
    },
    tests: {
      unit: [testRef("unit", "tests/build-dashboard-stats.test.ts")],
      integration: [
        testRef("integration", "tests/pro-membership-card.test.tsx"),
        testRef("integration", "tests/pro-membership-feedback.test.tsx"),
        fullAppIntegrationRef(
          "tests/integration/pro-membership-feedback.integration.ts",
        ),
        testRef("integration", "tests/persisted-subscription-query.test.ts"),
      ],
      e2e: [
        testRef("e2e", "tests/e2e/preview-sign-in.e2e.ts"),
        testRef("e2e", "tests/e2e/new-user-journey.e2e.ts"),
        testRef("e2e", "tests/e2e/create-edit-listing-flow.e2e.ts"),
        testRef("e2e", "tests/e2e/catalog-importer-onboarding.e2e.ts"),
      ],
    },
    steps: [
      {
        title: "Finish setup",
        states: [
          dashboardHomeState(
            "dashboard-home-desktop-setup",
            "Desktop setup guidance",
            "Combined incomplete profile and catalog guidance with the membership offer at the supported iPad width.",
            "/dashboard",
            false,
          ),
          dashboardHomeState(
            "dashboard-home-mobile-setup",
            "Mobile setup guidance",
            "The same combined setup guidance and membership offer at the supported phone width.",
            "/dashboard",
            false,
          ),
        ],
      },
      {
        title: "Start membership",
        states: [
          dashboardHomeState(
            "dashboard-home-desktop-upgrade",
            "Desktop membership upgrade",
            "A complete free catalog with the remaining Pro membership decision at the supported iPad width.",
            "/dashboard",
            false,
          ),
          dashboardHomeState(
            "dashboard-home-mobile-upgrade",
            "Mobile membership upgrade",
            "The same complete free catalog and Pro decision at the supported phone width.",
            "/dashboard",
            false,
          ),
        ],
      },
      {
        title: "Resolve billing",
        states: [
          dashboardHomeState(
            "dashboard-home-desktop-billing",
            "Desktop billing attention",
            "A complete catalog with past-due billing guidance and recovery actions at the supported iPad width.",
            "/dashboard",
            false,
          ),
          dashboardHomeState(
            "dashboard-home-mobile-billing",
            "Mobile billing attention",
            "The same past-due billing recovery state at the supported phone width.",
            "/dashboard",
            false,
          ),
        ],
      },
      {
        title: "Return as an established Pro",
        states: [
          dashboardHomeState(
            "dashboard-home-desktop-active-pro",
            "Desktop active Pro",
            "A complete active-Pro catalog after all conditional guidance disappears at the supported iPad width.",
            "/dashboard",
            false,
          ),
          dashboardHomeState(
            "dashboard-home-mobile-active-pro",
            "Mobile active Pro",
            "The same established-Pro dashboard at the supported phone width.",
            "/dashboard",
            false,
          ),
        ],
      },
    ],
  },
  {
    id: "profile-management",
    audience: "member",
    title: "Manage a grower profile",
    description:
      "Review realistic grower details, prepare profile edits, and inspect profile media at mobile and iPad sizes without saving changes.",
    implementation: {
      entryPoints: [
        {
          label: "Shared field snapshots and child acknowledgement",
          path: "src/hooks/use-form-commit.ts",
        },
        {
          label: "API/MCP usage evidence",
          path: "src/server/observability/api-usage.ts",
        },
        {
          label: "Managed disposable media fixtures",
          path: "scripts/atlas-media-fixtures.mjs",
        },
        {
          label: "Profile capture assertions",
          path: "tests/atlas/profile-management.atlas.ts",
        },
        {
          label: "Profile sections",
          path: "src/components/forms/profile-form.tsx",
        },
        {
          label: "Profile save and draft state",
          path: "src/hooks/use-profile-form.ts",
        },
        {
          label: "Structured editor conflict classification",
          path: "src/trpc/is-conflict-error.ts",
        },
        {
          label: "Profile image actions",
          path: "src/app/dashboard/profile/_components/profile-image-manager.tsx",
        },
        {
          label: "Remote MCP member authentication",
          path: "src/server/mcp/read-only-mcp.ts",
        },
        {
          label: "Production MCP proxy smoke test",
          path: "scripts/smoke-mcp-keepalive-local.mjs",
        },
        {
          label: "Member API authentication and account tier",
          path: "src/server/api/member-http.ts",
        },
        {
          label: "MCP OAuth resource discovery",
          path: "src/app/.well-known/oauth-protected-resource/api/mcp/server/route.ts",
        },
        {
          label: "Plugin submission package",
          path: "scripts/build-plugin.mjs",
        },
        {
          label: "Plugin review cases",
          path: "../../plugins/daylily-catalog/review-cases.json",
        },
      ],
      invariants: [
        "A save response acknowledges only its submitted fields and child version. Keep later drafts pending and block navigation until they are saved.",
        "Use five reserved local image records on the realistic profile in a runner-owned disposable snapshot. Refuse attach and explicit database modes.",
        "Keep field and content drafts during refresh and failed navigation saves.",
        "Refresh the garden name and the address used by View public catalog and Copy link after a profile change in another tab.",
        "Restoring a blank profile field leaves it clean. Clearing a saved garden name remains a change and saves a blank name.",
        "Include child content and media changes in the parent commit.",
        "Keep the selected photo and crop if upload preparation fails. Show the preparation error and retain the server's explicit rejection message.",
        "Ignore late URL validation results and keep drafts after rejected writes.",
        "Convert uppercase profile URL input to lowercase before validation and saving.",
        "Reject member MCP requests before database reads when the token, scope, or client is not allowed.",
        "Keep known MCP domain errors actionable; report unexpected read/write failures on the server and return a generic INTERNAL_ERROR.",
        "Record bounded API/MCP use with verified account provenance, logical call counts and persisted mutation results. Treat proxy and retention gaps as limits.",
        "Allow confirmed non-Pro remote writes within dashboard limits; reject unconfirmed billing and keep destructive MCP actions in dashboard approval.",
        "Publish MCP endpoint resource metadata and complete tool-level OAuth challenges.",
        "Keep the app idle timeout above Caddy's 120 seconds. Verify real MCP requests through Caddy in Docker image CI.",
        "Build the complete plugin with a reviewer video URL kept outside public source. Reuse sample records on repeated review runs.",
        "Store member versions as integer milliseconds and preserve stale-write rejection.",
        "Classify editor save conflicts by the tRPC code; keep drafts and load the latest version only on explicit recovery.",
      ],
    },
    tests: {
      unit: [testRef("unit", "tests/profile-slug-rules.test.ts")],
      integration: [
        testRef("integration", "tests/atlas-media-fixtures.test.ts"),
        testRef("integration", "tests/atlas-browser-diagnostics.test.ts"),
        testRef("integration", "tests/oauth-metadata.test.ts"),
        testRef("integration", "tests/mcp-read-only.test.ts"),
        fullAppIntegrationRef("tests/integration/api-usage.integration.ts"),
        fullAppIntegrationRef("tests/integration/mcp-errors.integration.ts"),
        testRef(
          "integration",
          "tests/member-version-storage.integration.test.ts",
        ),
        testRef("integration", "tests/daylily-plugin-package.test.ts"),
        testRef(
          "integration",
          "tests/member-non-pro-access.integration.test.ts",
        ),
        testRef("integration", "tests/slug-change-confirm-dialog.test.tsx"),
        testRef("integration", "tests/profile-form-content-rebase.test.tsx"),
        testRef(
          "integration",
          "tests/dashboard-db-user-profile-router.test.ts",
        ),
        testRef(
          "integration",
          "tests/dashboard-db-user-profile-slug-router.test.ts",
        ),
        testRef("integration", "tests/image-preview-dialog.test.tsx"),
        fullAppIntegrationRef(
          "tests/integration/profile-slug-validation.integration.ts",
        ),
        fullAppIntegrationRef(
          "tests/integration/profile-workflow.integration.ts",
        ),
        fullAppIntegrationRef(
          "tests/integration/editor-conflict.integration.ts",
        ),
      ],
      e2e: [testRef("e2e", "tests/e2e/new-user-journey.e2e.ts")],
    },
    steps: [
      {
        title: "Review the profile",
        states: [
          profileState(
            "profile-management-desktop-populated",
            "Desktop populated profile",
            "Realistic grower details, five local fixture images, and catalog content at the supported iPad width.",
            "/dashboard/profile",
          ),
          profileState(
            "profile-management-mobile-populated",
            "Mobile populated profile",
            "The same realistic grower profile and media at the supported phone width.",
            "/dashboard/profile",
          ),
        ],
      },
      {
        title: "Prepare profile edits",
        states: [
          profileState(
            "profile-management-desktop-dirty",
            "Desktop unsaved profile edit",
            "A changed garden name with Save Changes enabled, before any mutation.",
            "/dashboard/profile",
            false,
          ),
          profileState(
            "profile-management-mobile-dirty",
            "Mobile unsaved profile edit",
            "The same unsaved profile state at the supported phone width.",
            "/dashboard/profile",
            false,
          ),
          profileState(
            "profile-management-desktop-url-warning",
            "Desktop profile URL warning",
            "The described warning shown before profile URL editing is unlocked.",
            "/dashboard/profile",
            false,
          ),
          profileState(
            "profile-management-mobile-url-warning",
            "Mobile profile URL warning",
            "The same profile URL warning at the supported phone width.",
            "/dashboard/profile",
            false,
          ),
          profileState(
            "profile-management-desktop-url-invalid",
            "Desktop invalid profile URL",
            "Inline minimum-length feedback for an unsaved profile URL.",
            "/dashboard/profile",
            false,
          ),
          profileState(
            "profile-management-mobile-url-invalid",
            "Mobile invalid profile URL",
            "The same invalid profile URL feedback at the supported phone width.",
            "/dashboard/profile",
            false,
          ),
        ],
      },
      {
        title: "Inspect profile media",
        states: [
          profileState(
            "profile-management-desktop-preview",
            "Desktop profile image preview",
            "A local fixture profile image opened in the complete gallery preview.",
            "/dashboard/profile",
            false,
          ),
          profileState(
            "profile-management-mobile-preview",
            "Mobile profile image preview",
            "The same gallery preview at the supported phone width.",
            "/dashboard/profile",
            false,
          ),
        ],
      },
    ],
  },
  {
    id: "listing-management",
    audience: "member",
    title: "Find, create, and edit listings",
    description:
      "Manage a production-shaped catalog through the same dashboard controls members use.",
    implementation: {
      entryPoints: [
        {
          label: "Shared field snapshots and child acknowledgement",
          path: "src/hooks/use-form-commit.ts",
        },
        {
          label: "Dashboard collection lifetime",
          path: "src/app/dashboard/_components/dashboard-db-provider.tsx",
        },
        {
          label: "Native catalog collections and confirmed writes",
          path: "src/app/dashboard/_lib/dashboard-db/collections.ts",
        },
        {
          label: "Listing creation and retry identity",
          path: "src/app/dashboard/listings/_components/create-listing-dialog.tsx",
        },
        {
          label: "Listing mutations",
          path: "src/server/api/routers/dashboard-db/listing.ts",
        },
        {
          label: "Remote member write adapter",
          path: "src/server/mcp/member-write-mcp.ts",
        },
        {
          label: "Listing edit form",
          path: "src/components/forms/listing-form.tsx",
        },
        {
          label: "Bulk listing actions",
          path: "src/app/dashboard/listings/_components/listing-bulk-actions.tsx",
        },
        {
          label: "Selection and filtered items",
          path: "src/components/listing-selection-toolbar.tsx",
        },
        {
          label: "Selected rows and view",
          path: "src/hooks/use-listing-selection.ts",
        },
        {
          label: "Compact pinned selection column",
          path: "src/components/data-table/data-table.tsx",
        },
        {
          label: "Shared list picker and creation",
          path: "src/components/multi-list-select.tsx",
        },
        {
          label: "Confirmation dialog primitives",
          path: "src/components/ui/alert-dialog.tsx",
        },
        {
          label: "Listing price and field validation",
          path: "src/components/forms/listing-details-fields.tsx",
        },
        {
          label: "Cultivar link and name sync",
          path: "src/components/ahs-listing-link.tsx",
        },
        {
          label: "Listing save and draft state",
          path: "src/components/forms/use-listing-form.ts",
        },
        {
          label: "Structured editor conflict classification",
          path: "src/trpc/is-conflict-error.ts",
        },
        {
          label: "Listing editor history",
          path: "src/app/dashboard/listings/_components/edit-listing-dialog.tsx",
        },
      ],
      invariants: [
        "A save response acknowledges only its submitted fields and child version. Keep later drafts pending and block navigation until they are saved.",
        "Await the current Clerk session token before member bootstrap and batched requests. Keep server member binding and do not replay writes after authentication failure.",
        "Update local table filters and pagination through browser history without route navigation. Restore table state when browser history changes the URL. Opening and closing an editor must preserve the current browser filters, including changes after the last React render.",
        "Keep dashboard collections active while the provider is ready, including idle editors.",
        "The dashboard renders the member's saved catalog before refresh completes. Old refreshes must not replace confirmed writes; successful refreshes reconcile additions and deletions.",
        "Copied listing links use the listing owner ID until the profile URL loads. Loading the profile must not close an open row menu.",
        "Reject old dashboard API routes before writing data. Show reload instructions and keep the unsaved form open.",
        "Bind dashboard requests, including billing, to the member that opened the session. Reject a changed member identity before reads or writes. Require the binding on dashboardV2 requests.",
        "Store member versions as integer milliseconds and preserve stale-write rejection.",
        "Classify editor save conflicts by the tRPC code; keep drafts and load the latest version only on explicit recovery.",
        "Reuse the same create request ID for the same draft after lost create confirmation. Keep one saved listing after retry and include that ID in the failure report.",
        "Scope listing writes to the authenticated user on the server.",
        "The Bulk actions menu uses the full selection across pages and filters. Confirm every title and warn when filters hide selected listings. View selected bypasses filters without changing them; Back to results restores the search. Keep Clear selection beside the menu; it or the last deselection leaves the review view. Deletion warns about listing images and requires typing DELETE; long selections scroll without hiding the confirmation controls. Add to list can select or create a destination through the shared picker, including the member's first list. Creation alone does not add listings; confirm the batch before changing memberships. Preserve other memberships and visibility. Stop Add to list and Delete on the first failure with the confirmed count.",
        "Keep the page checkbox scoped to the current page. Select all matching listings across pages using the active filters. Hide or publish with one atomic update, skip unchanged rows, and reject stale selections.",
        "Start confirmed bulk listing actions on the first results page so deletions and filter changes cannot leave an empty page with no navigation.",
        "Deleting an owned listing removes its Image and ImageAsset database records in the same transaction. Keep other listings' image records and retain stored image files.",
        "Enforce the same non-Pro create cap for dashboard, member API, and MCP callers. Reuse the confirmed tier within each remote request.",
        "Validate before save and keep the form open when save fails.",
        "Paste one price into the current selection. Keep remote clears and equivalent amounts on refresh. Keep the original version while editing a price that changed elsewhere, even when a keystroke matches either price. Keep a conflicting draft and its original version through edits and refreshes until discard.",
        "Accept only whole dollars or blank for new and changed prices. Keep zero distinct from blank. Show invalid drafts and block saves. Keep stored fractional prices visible and omit unchanged prices from updates.",
        "Save listing fields through the editor. Write media and membership changes at once and mark the parent for commit. Apply a confirmed cultivar name before checking the draft for conflicts.",
        "Keep drafts after rejected saves and canceled browser history changes. After Lists opens, Back must restore the listing editor.",
        "Confirm saved values after a new page load.",
      ],
    },
    tests: {
      unit: [testRef("unit", "tests/listings-search-normalization.test.tsx")],
      integration: [
        testRef("integration", "tests/trpc-session-token.integration.test.ts"),
        testRef("integration", "tests/table-url-filters.test.ts"),
        testRef(
          "integration",
          "tests/member-version-storage.integration.test.ts",
        ),
        testRef("integration", "tests/daylily-plugin-package.test.ts"),
        testRef(
          "integration",
          "tests/dashboard-db-listing-entitlements.integration.test.ts",
        ),
        testRef(
          "integration",
          "tests/member-non-pro-access.integration.test.ts",
        ),
        testRef("integration", "tests/listings-table-filter-columns.test.tsx"),
        testRef("integration", "tests/create-listing-dialog.test.tsx"),
        testRef("integration", "tests/listing-dialog-query-state.test.tsx"),
        testRef(
          "integration",
          "tests/listing-form-refresh.integration.test.tsx",
        ),
        testRef("integration", "tests/listing-form-side-mutation.test.tsx"),
        testRef("integration", "tests/edit-listing-dialog-url-sync.test.tsx"),
        fullAppIntegrationRef(
          "tests/integration/create-edit-listing.integration.ts",
        ),
        fullAppIntegrationRef(
          "tests/integration/bulk-listing-actions.integration.ts",
        ),
        fullAppIntegrationRef(
          "tests/integration/dashboard-cache.integration.ts",
        ),
        fullAppIntegrationRef("tests/integration/editor-save.integration.ts"),
        fullAppIntegrationRef(
          "tests/integration/editor-conflict.integration.ts",
        ),
        fullAppIntegrationRef(
          "tests/integration/surface-history.integration.ts",
        ),
      ],
      e2e: [
        testRef("e2e", "tests/e2e/dashboard-listings-search-touch.e2e.ts"),
        testRef("e2e", "tests/e2e/listings-page-features.e2e.ts"),
        testRef("e2e", "tests/e2e/create-edit-listing-flow.e2e.ts"),
      ],
    },
    steps: [
      {
        title: "Orient in a real catalog",
        states: [
          listingState(
            "listing-management-table",
            "Listings table",
            "A compact page of a production-sized member catalog.",
            "/dashboard/listings?size=10",
          ),
          listingState(
            "listing-management-row-actions",
            "Listing row actions",
            "The visible actions available for an existing listing.",
            "/dashboard/listings?size=10",
            false,
          ),
        ],
      },
      {
        title: "Find the right listings",
        states: [
          listingState(
            "listing-management-query",
            "Listing search",
            "A member query narrowed to matching catalog rows.",
            "/dashboard/listings?size=10&query=Richfield%20Muriel",
          ),
          listingState(
            "listing-management-advanced",
            "Advanced listing search",
            "The detailed field-by-field search controls.",
            "/dashboard/listings?size=10",
            false,
          ),
          listingState(
            "listing-management-for-sale",
            "For sale filter",
            "The catalog narrowed to listings currently offered for sale.",
            "/dashboard/listings?size=10",
            false,
          ),
          listingState(
            "listing-management-list-filter",
            "List filter choices",
            "The member's real lists available as listing filters.",
            "/dashboard/listings?size=10",
            false,
          ),
          listingState(
            "listing-management-sort",
            "Sorted listings",
            "The table sorted through its visible Title column control.",
            "/dashboard/listings?size=10",
            false,
          ),
          listingState(
            "listing-management-page-two",
            "Listings page two",
            "The next compact page in a production-sized catalog.",
            "/dashboard/listings?size=10&page=2",
          ),
          listingState(
            "listing-management-no-results",
            "No matching listings",
            "Clear feedback when no member listing matches a query.",
            "/dashboard/listings?size=10&query=no-such-member-listing",
          ),
        ],
      },
      {
        title: "Create a listing",
        states: [
          listingState(
            "listing-management-create-empty",
            "Create listing",
            "The empty listing dialog before selecting a cultivar.",
            "/dashboard/listings?size=10",
            false,
          ),
          listingState(
            "listing-management-cultivar-picker",
            "Cultivar picker results",
            "Real AHS cultivar matches inside the listing creation flow.",
            "/dashboard/listings?size=10",
            false,
          ),
          listingState(
            "listing-management-create-selected",
            "Cultivar selected",
            "A create form populated from a selected cultivar without saving it.",
            "/dashboard/listings?size=10",
            false,
          ),
        ],
      },
      {
        title: "Edit a listing",
        states: [
          listingState(
            "listing-management-edit-populated",
            "Edit populated listing",
            "An existing real listing with images, status, notes, and linked data.",
            "/dashboard/listings?size=10",
            false,
          ),
          listingState(
            "listing-management-edit-validation",
            "Empty required listing name",
            "The current edit state after clearing the required name, before saving.",
            "/dashboard/listings?size=10",
            false,
          ),
          listingState(
            "listing-management-list-picker",
            "Listing membership picker",
            "The real lists available while editing a listing.",
            "/dashboard/listings?size=10",
            false,
          ),
        ],
      },
    ],
  },
  {
    id: "tag-printing",
    audience: "member",
    title: "Create and print plant tags",
    description:
      "Choose a useful tag preset or create a custom template from real listing fields.",
    implementation: {
      entryPoints: [
        {
          label: "Tag search and selection",
          path: "src/app/dashboard/tags/_components/tag-print-table.tsx",
        },
        {
          label: "Tag design and output actions",
          path: "src/app/dashboard/tags/_components/use-tag-designer-controller.ts",
        },
        {
          label: "Print document geometry",
          path: "src/app/dashboard/tags/_components/tag-designer-html.ts",
        },
        {
          label: "Atlas app readiness",
          path: "scripts/atlas-app-readiness.mjs",
        },
        {
          label: "Atlas member workspace readiness",
          path: "tests/atlas/atlas-member-readiness.ts",
        },
      ],
      invariants: [
        "Keep selected listings for output when search filters change.",
        "Keep private search text in the browser and out of shared URLs.",
        "Preserve physical tag and sheet dimensions in preview, print, and downloads.",
      ],
    },
    tests: {
      unit: [testRef("unit", "tests/tag-designer-model.test.ts")],
      integration: [
        testRef("integration", "tests/tag-designer-panel.test.tsx"),
        testRef("integration", "tests/tag-print-table.test.ts"),
        testRef("integration", "tests/atlas-app-readiness.test.ts"),
        fullAppIntegrationRef(
          "tests/integration/atlas-member-readiness.integration.ts",
        ),
        fullAppIntegrationRef("tests/integration/tag-printing.integration.ts"),
        fullAppIntegrationRef("tests/integration/tags-search.integration.ts"),
      ],
      e2e: [],
    },
    steps: [
      {
        title: "Choose tag content",
        states: [
          tagState(
            "tag-printing-unselected",
            "No listing selected",
            "Sample preview and disabled output controls before selecting listings.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-no-results",
            "No listing matches the filter",
            "A filtered table with no matching rows.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-garden-id",
            "Garden ID tags",
            "The compact default preset across eight listings with long, short, complete, and incomplete data.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-output-menu",
            "Output menu",
            "Available tag downloads for selected listings.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-qr-off",
            "QR code off",
            "Selected tags with QR codes disabled.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-invalid-size",
            "Invalid custom tag size",
            "Validation keeps the last valid physical tag width.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-custom-size",
            "Custom tag size",
            "A valid user-defined physical tag width.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-simple-name",
            "Simple name tags",
            "The most legible name-only preset across the same mixed listing batch.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-sale-tag",
            "Sale tags",
            "A compact sales preset that includes price where available and omits missing values cleanly.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-grower-details",
            "Grower detail tags",
            "The roomier preset with bloom, scape, season, habit, and identity details.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-custom",
            "Custom tag template",
            "The line-based custom editor combining listing fields in a live tag preview.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-ai-instructions",
            "AI template instructions",
            "Copyable syntax guidance with every available tag field and the current template.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-sheet",
            "Sheet creator",
            "The secondary sheet workflow using the same selected tags and current custom layout.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-sheet-quantity",
            "Sheet quantity",
            "Two copies of each selected label in the sheet preview.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-sheet-invalid",
            "Sheet cannot fit tags",
            "Invalid sheet geometry blocks print and download controls.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-mobile-garden-id",
            "Garden ID tags on mobile",
            "The selected listing, template, preview, output controls, and table at a phone width.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-mobile-sheet",
            "Sheet creator on mobile",
            "The sheet settings, preview, and actions at a phone width.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-dark-garden-id",
            "Garden ID tags in dark theme",
            "Dark app controls around a paper-accurate light tag preview.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-saved-template",
            "Saved template",
            "A browser-local tag template appears in the template picker.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-delete-confirmation",
            "Delete template confirmation",
            "The destructive action asks for confirmation before removing a saved template.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-mobile-saved-template",
            "Saved template on mobile",
            "The browser-local template choice remains usable at a phone width.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-mobile-delete-confirmation",
            "Delete template confirmation on mobile",
            "The confirmation and destructive action remain readable at a phone width.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-template-errors",
            "Custom template errors",
            "The editor links unknown-field and layout validation messages to its instructions.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-ai-manual-copy",
            "Manual AI instructions copy",
            "Clipboard rejection selects the complete prompt and gives manual copy instructions.",
            "/dashboard/tags",
            false,
          ),
          tagState(
            "tag-printing-mobile-ai-manual-copy",
            "Manual AI instructions copy on mobile",
            "An unavailable clipboard selects the prompt and shows manual copy feedback at a phone width.",
            "/dashboard/tags",
            false,
          ),
        ],
      },
    ],
  },
  {
    id: "listing-media",
    audience: "member",
    title: "Manage listing images",
    description:
      "Review, preview, reorder, remove, and prepare listing photos without sending an upload.",
    implementation: {
      entryPoints: [
        {
          label: "Managed disposable media fixtures",
          path: "scripts/atlas-media-fixtures.mjs",
        },
        { label: "Managed Atlas runner", path: "scripts/run-atlas-flow.mjs" },
        {
          label: "Listing media capture assertions",
          path: "tests/atlas/listing-media.atlas.ts",
        },
      ],
      invariants: [
        "Use two reserved synthetic listings with nine local images and zero images. Keep the surrounding realistic catalog.",
        "Create media fixtures only in a runner-owned disposable snapshot. Refuse BASE_URL, DATABASE_URL, and ATLAS_DATABASE_URL overrides before any write.",
        "Keep populated, empty, preview, crop, reorder, and delete-confirmation assertions. Do not send an upload.",
        "Delete only the selected image. Keep survivor order values; apply the full canonical image set after a reorder, including images absent from the browser.",
      ],
    },
    tests: {
      unit: [testRef("unit", "tests/use-image-upload.test.ts")],
      integration: [
        testRef("integration", "tests/atlas-media-fixtures.test.ts"),
        testRef("integration", "tests/atlas-browser-diagnostics.test.ts"),
        testRef("integration", "tests/image-upload.test.tsx"),
        testRef("integration", "tests/dashboard-db-image-router.test.ts"),
        fullAppIntegrationRef("tests/integration/listing-media.integration.ts"),
      ],
      e2e: [testRef("e2e", "tests/e2e/listing-image-manager.e2e.ts")],
    },
    steps: [
      {
        title: "Review listing photos",
        states: [
          listingMediaState(
            "listing-media-desktop-populated",
            "Desktop populated image grid",
            "Nine local fixture photos in the four-column desktop manager.",
            "/dashboard/listings?size=10&query=Atlas%20Media%20Populated",
            false,
          ),
          listingMediaState(
            "listing-media-mobile-populated",
            "Mobile populated image grid",
            "The same listing photos in the two-column mobile manager.",
            "/dashboard/listings?size=10&query=Atlas%20Media%20Populated",
            false,
          ),
          listingMediaState(
            "listing-media-desktop-empty",
            "Desktop empty image manager",
            "A listing with no owned photos and its available upload dropzone.",
            "/dashboard/listings?size=10&query=Atlas%20Media%20Empty",
            false,
          ),
          listingMediaState(
            "listing-media-mobile-empty",
            "Mobile empty image manager",
            "The empty owned-photo state and upload dropzone on a phone.",
            "/dashboard/listings?size=10&query=Atlas%20Media%20Empty",
            false,
          ),
        ],
      },
      {
        title: "Inspect a photo",
        states: [
          listingMediaState(
            "listing-media-desktop-preview",
            "Desktop full-size preview",
            "A listing photo opened in the real gallery preview.",
            "/dashboard/listings?size=10&query=Atlas%20Media%20Populated",
            false,
          ),
          listingMediaState(
            "listing-media-mobile-preview",
            "Mobile full-size preview",
            "The same gallery preview at the phone viewport.",
            "/dashboard/listings?size=10&query=Atlas%20Media%20Populated",
            false,
          ),
        ],
      },
      {
        title: "Prepare a change",
        states: [
          listingMediaState(
            "listing-media-delete-confirmation",
            "Delete image confirmation",
            "The destructive confirmation before any listing photo is removed.",
            "/dashboard/listings?size=10&query=Atlas%20Media%20Populated",
            false,
          ),
          listingMediaState(
            "listing-media-reorder-active",
            "Pointer reorder target",
            "The first photo held between the first two slots with the sortable control active, before dropping.",
            "/dashboard/listings?size=10&query=Atlas%20Media%20Populated",
            false,
          ),
          listingMediaState(
            "listing-media-desktop-crop",
            "Desktop selected-file crop",
            "A local image selected for cropping before any upload request.",
            "/dashboard/listings?size=10&query=Atlas%20Media%20Empty",
            false,
          ),
          listingMediaState(
            "listing-media-mobile-crop",
            "Mobile selected-file crop",
            "The same pre-upload crop controls on a phone.",
            "/dashboard/listings?size=10&query=Atlas%20Media%20Empty",
            false,
          ),
        ],
      },
    ],
  },
  {
    id: "list-management",
    audience: "member",
    title: "Organize catalog listings into a list",
    description:
      "Review real catalog lists, start a collection, and manage listing membership at mobile and desktop sizes.",
    implementation: {
      entryPoints: [
        {
          label: "First-list dashboard action",
          path: "src/app/dashboard/_components/stats-card.tsx",
        },
        {
          label: "List creation and retry identity",
          path: "src/app/dashboard/lists/_components/create-list-dialog.tsx",
        },
        {
          label: "List picker creation and retry identity",
          path: "src/components/multi-list-select.tsx",
        },
        {
          label: "Listing picker membership command",
          path: "src/components/forms/use-listing-form.ts",
        },
        {
          label: "Atomic list membership and version write",
          path: "src/server/db/list-membership.ts",
        },
        {
          label: "Lists overview",
          path: "src/app/dashboard/lists/_components/lists-table.tsx",
        },
        {
          label: "List mutations and account limits",
          path: "src/server/api/routers/dashboard-db/list.ts",
        },
        {
          label: "List editor save and draft state",
          path: "src/components/forms/list-form.tsx",
        },
        {
          label: "List deletion guidance",
          path: "src/components/list-delete-dialog.tsx",
        },
        {
          label: "Structured editor conflict classification",
          path: "src/trpc/is-conflict-error.ts",
        },
        {
          label: "List membership and navigation",
          path: "src/app/dashboard/lists/[listId]/page.tsx",
        },
        {
          label: "List editor history",
          path: "src/app/dashboard/lists/_hooks/use-list-surface-state.ts",
        },
        {
          label: "Server request correlation",
          path: "src/server/observability/log-context.ts",
        },
        {
          label: "Browser request correlation",
          path: "src/trpc/correlated-fetch.ts",
        },
        {
          label: "Browser request logs",
          path: "src/trpc/client-links.ts",
        },
        {
          label: "Structured logs and safe attributes",
          path: "src/lib/telemetry.ts",
        },
      ],
      invariants: [
        "Open the first-list editor at /dashboard/lists?creating=true and preserve Save, reopen, and reload behavior.",
        "Keep the same request identity when a list form or picker retries unchanged create data after lost confirmation. Use a new identity for changed create data or a new form operation.",
        "Store member versions as integer milliseconds and preserve stale-write rejection.",
        "Classify editor save conflicts by the tRPC code; keep drafts and load the latest version only on explicit recovery.",
        "Save list fields through the editor; write membership changes at once and mark the parent for commit.",
        "Apply each picker membership action in one batch. Reject all changes if any target is foreign or has a newer version.",
        "Read the affected lists after an uncertain reply. Accept the change only when current membership confirms the requested result.",
        "Keep confirmed list membership current when commands overlap, including after a reload with catalog reads unavailable.",
        "Order targeted reads with writes so a delayed response cannot replace a later confirmed edit.",
        "Keep queued commands bound to their original member and reject them if authentication changes before dispatch.",
        "Enforce the same non-Pro list cap for dashboard, member API, and MCP callers, including safe create retries.",
        "Keep drafts after rejected saves and canceled browser history changes. After Listings opens, Back must restore the list editor.",
        "Keep title and actions pinned in the overview; keep selection and title pinned in Manage List.",
        "Explain populated-list deletion in both entry points and link to Manage list. Keep catalog listings, photos, and other memberships when removing a list membership. Reject deletion if another session adds a listing after the empty-list review.",
        "Use the same correlation ID in request headers, responses, browser logs, and server logs for successful requests and rejected deletions.",
        "Keep the verified Clerk identity on procedure failures before member lookup. Isolate concurrent members and ignore browser-supplied identities.",
        "Keep list descriptions out of diagnostic logs.",
      ],
    },
    tests: {
      unit: [testRef("unit", "tests/manage-list-columns.test.ts")],
      integration: [
        testRef(
          "integration",
          "tests/member-version-storage.integration.test.ts",
        ),
        testRef("integration", "tests/member-versioning.integration.test.ts"),
        testRef("integration", "tests/daylily-plugin-package.test.ts"),
        testRef("integration", "tests/add-listings-combobox.test.tsx"),
        testRef(
          "integration",
          "tests/member-non-pro-access.integration.test.ts",
        ),
        testRef("integration", "tests/list-form-boundary-save.test.tsx"),
        testRef(
          "integration",
          "tests/manage-list-page-membership-commit.test.tsx",
        ),
        fullAppIntegrationRef(
          "tests/integration/list-management.integration.ts",
        ),
        fullAppIntegrationRef("tests/integration/editor-save.integration.ts"),
        fullAppIntegrationRef(
          "tests/integration/editor-conflict.integration.ts",
        ),
        fullAppIntegrationRef(
          "tests/integration/surface-history.integration.ts",
        ),
      ],
      e2e: [
        testRef("e2e", "tests/e2e/lists-page-features.e2e.ts"),
        testRef("e2e", "tests/e2e/manage-list-page-features.e2e.ts"),
      ],
    },
    steps: [
      {
        title: "Review catalog lists",
        states: [
          listState(
            "list-management-desktop-library",
            "Desktop list library",
            "Seven realistic Rolling Oaks collections with listing counts and member actions.",
            "/dashboard/lists",
          ),
          listState(
            "list-management-mobile-library",
            "Mobile list library",
            "The same member collections at the supported phone size.",
            "/dashboard/lists",
          ),
        ],
      },
      {
        title: "Start a collection",
        states: [
          listState(
            "list-management-desktop-create",
            "Desktop new list",
            "A named but unsaved collection with the save actions ready.",
            "/dashboard/lists?creating=true",
            false,
          ),
          listState(
            "list-management-mobile-create",
            "Mobile new list",
            "The same unsaved collection surface at the supported phone size.",
            "/dashboard/lists?creating=true",
            false,
          ),
        ],
      },
      {
        title: "Manage a populated collection",
        states: [
          listState(
            "list-management-desktop-populated",
            "Desktop populated list",
            "A real 22-listing introductions collection with editable details and membership controls.",
            "/dashboard/lists/7",
          ),
          listState(
            "list-management-mobile-populated",
            "Mobile populated list",
            "The same realistic collection and listings table at the supported phone size.",
            "/dashboard/lists/7",
          ),
        ],
      },
      {
        title: "Find a listing to add",
        states: [
          listState(
            "list-management-desktop-add",
            "Desktop add-listing results",
            "A catalog listing outside the collection found through the real add-listing dialog.",
            "/dashboard/lists/7",
            false,
          ),
          listState(
            "list-management-mobile-add",
            "Mobile add-listing results",
            "The same filtered add-listing choice at the supported phone size.",
            "/dashboard/lists/7",
            false,
          ),
        ],
      },
      {
        title: "Review a removal",
        states: [
          listState(
            "list-management-desktop-remove",
            "Desktop remove confirmation",
            "A selected real listing at the final confirmation before removal.",
            "/dashboard/lists/7",
            false,
          ),
          listState(
            "list-management-mobile-remove",
            "Mobile remove confirmation",
            "The same non-destructive review state at the supported phone size.",
            "/dashboard/lists/7",
            false,
          ),
        ],
      },
    ],
  },
  {
    id: "buyer-inquiry",
    audience: "public",
    title: "Choose a listing and contact its seller",
    description:
      "Build a request from a priced listing. On a phone, close the form and reopen it with the same cart. Check each contact state without sending a real message.",
    tests: {
      unit: [testRef("unit", "tests/use-cart.test.tsx")],
      integration: [
        testRef("integration", "tests/contact-form.test.tsx"),
        testRef("integration", "tests/floating-cart-button.test.tsx"),
        testRef("integration", "tests/public-inquiry.test.ts"),
        testRef("integration", "tests/public-inquiry-rate-limit.test.ts"),
        testRef("integration", "tests/atlas-app-readiness.test.ts"),
        testRef("integration", "tests/public-router-send-message.test.ts"),
        fullAppIntegrationRef(
          "tests/integration/buyer-inquiry-email.integration.ts",
        ),
      ],
      e2e: [],
    },
    steps: [
      {
        title: "Choose an item",
        states: [
          buyerState(
            "buyer-priced-listing",
            "Priced listing",
            "A real public listing with price, images, seller contact, and cart action.",
            "/starcrossedseeds/unpredictable",
          ),
          buyerState(
            "buyer-item-added",
            "Item added to cart",
            "The listing immediately after its visible cart action succeeds.",
            "/starcrossedseeds/unpredictable",
            false,
          ),
        ],
      },
      {
        title: "Contact the seller",
        states: [
          buyerState(
            "buyer-contact-empty",
            "Message-only contact form",
            "The seller contact dialog before the buyer adds an item.",
            "/starcrossedseeds/unpredictable",
            false,
          ),
          buyerState(
            "buyer-contact-cart",
            "Contact form with cart",
            "Check current offers on every visit. Include the selected listing once in the request subtotal and both emails. Keep removed flowers out. Flag offers the grower no longer lists.",
            "/starcrossedseeds/unpredictable",
            false,
          ),
          buyerState(
            "buyer-cart-quantity",
            "Adjusted cart quantity",
            "The request after the buyer increases the listing quantity.",
            "/starcrossedseeds/unpredictable",
            false,
          ),
        ],
      },
      {
        title: "Review the request",
        states: [
          buyerState(
            "buyer-cart-removed",
            "Cart item removed",
            "The contact form after removing the only requested listing.",
            "/starcrossedseeds/unpredictable",
            false,
          ),
          buyerState(
            "buyer-email-invalid",
            "Invalid contact email",
            "Inline validation for an invalid buyer email address.",
            "/starcrossedseeds/unpredictable",
            false,
          ),
          buyerState(
            "buyer-ready-to-send",
            "Message ready to send",
            "A valid message-only inquiry ready for submission, without sending it.",
            "/starcrossedseeds/unpredictable",
            false,
          ),
        ],
      },
    ],
  },
];
export const statesForFlow = (flow) =>
  flow.steps.flatMap((step) => step.states);
export function getAtlasFlow(flowId, flows = ATLAS_FLOWS) {
  const flow = flows.find(({ id }) => id === flowId);
  if (!flow) throw new Error(`Unknown Atlas flow: ${flowId}`);
  return flow;
}
export function getAtlasState(stateId, flow) {
  const found = (flow ? [flow] : ATLAS_FLOWS)
    .flatMap(statesForFlow)
    .find(({ id }) => id === stateId);
  if (!found) throw new Error(`Unknown Atlas state: ${stateId}`);
  return found;
}
export function resolveLiveStateUrl(stateItem, baseURL) {
  return stateItem.urlReproducible && stateItem.url
    ? new URL(stateItem.url, baseURL).toString()
    : null;
}
export function confidenceCommandsForFlow(flow) {
  const integrationReferences = flow.tests.integration;
  const vitestFiles = [...flow.tests.unit, ...integrationReferences]
    .filter(({ runner }) => runner === "vitest")
    .map(({ path: testPath }) => testPath);
  const fullAppIntegrationFiles = integrationReferences
    .filter(({ runner }) => runner === "full-app-integration")
    .map(({ path: testPath }) => testPath);
  const e2eFiles = flow.tests.e2e.map(({ path: testPath }) => testPath);
  return [
    vitestFiles.length
      ? `pnpm main exec vitest run --maxWorkers=1 ${vitestFiles.join(" ")}`
      : null,
    fullAppIntegrationFiles.length
      ? `node apps/main/scripts/run-integration-local.mjs ${fullAppIntegrationFiles.join(" ")}`
      : null,
    e2eFiles.length
      ? `pnpm main env:dev playwright test --retries=0 ${e2eFiles.join(" ")}`
      : null,
  ].filter(Boolean);
}
export function validateAtlasFlows({ flows = ATLAS_FLOWS, appRoot }) {
  const stateIds = new Set();
  const captures = new Set();
  const allowedLayers = new Set(["unit", "integration", "e2e"]);
  for (const flow of flows) {
    if (flow.implementation) {
      for (const entryPoint of flow.implementation.entryPoints) {
        if (!existsSync(path.resolve(appRoot, entryPoint.path)))
          throw new Error(
            `Missing implementation entry point: ${entryPoint.path}`,
          );
      }
    }
    for (const layer of Object.keys(flow.tests)) {
      if (!allowedLayers.has(layer))
        throw new Error(`Invalid test layer: ${layer}`);
    }
    for (const references of Object.values(flow.tests)) {
      for (const reference of references) {
        if (!existsSync(path.resolve(appRoot, reference.path)))
          throw new Error(`Missing referenced test: ${reference.path}`);
      }
    }
    for (const stateItem of statesForFlow(flow)) {
      if (stateIds.has(stateItem.id))
        throw new Error(`Duplicate Atlas state id: ${stateItem.id}`);
      if (captures.has(stateItem.capture))
        throw new Error(`Duplicate Atlas capture: ${stateItem.capture}`);
      if (!stateItem.reproductionCommand)
        throw new Error(`Missing reproduction command: ${stateItem.id}`);
      if (!existsSync(path.resolve(appRoot, stateItem.captureSpec)))
        throw new Error(`Missing capture spec: ${stateItem.captureSpec}`);
      stateIds.add(stateItem.id);
      captures.add(stateItem.capture);
    }
  }
  return true;
}
export function missingFreshStateIds(flow, captureDirectory, startedAt) {
  return statesForFlow(flow)
    .filter(({ capture }) => {
      const file = path.join(captureDirectory, capture);
      return !existsSync(file) || statSync(file).mtimeMs < startedAt;
    })
    .map(({ id }) => id);
}
