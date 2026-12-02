# SortSwift Market

React inventory workbench with persistent Cloudflare D1 storage, a GitHub Pages front end, and a dedicated Cloudflare Worker backend. The original Vinext entry remains available during migration. Original CSV values remain separate from retrieved market data. The app supports large imports, updates, replacement, search, filters, configurable columns, sales-date filters and exports.

## API.SH configuration

Configure the backend secret `API_SH_API_KEY`. It is never accepted from or returned to the browser. Existing encrypted TCGAPIs credentials are not reused. No paid data is requested on app load or import.

The existing provider monthly spending limit of 1,000 credits is never changed. The app reads `/v1/account`, `/v1/account/usage` and `/v1/account/logs` for free. Only `credits.free` is used as the free balance. Combined, plan and purchased balances are excluded. Provider `free_resets_at` and UTC spending information determine resets. A separate app ceiling never exceeds 1,000 monthly credits.

Every on-demand pull shows its API credit estimate before confirmation. The only paid request allowed is the sales-history endpoint with `range=annual`, `raw=0`, and a field projection for product/SKU identifiers, dates and quantities sold. This retrieves the widest history API.SH provides: up to one year of weekly totals. It remains one credit per unique Product ID. Product/pricing and listing endpoints are blocked before reserving credits. Extra fields are stripped before cached responses are saved. Compatible older annual cache entries are reused without another paid request.

D1 transactions reserve the free allowance before requests, shared by provider account. Reservations also enforce the approved refresh budget. Costs from headers and response metadata are recorded even on unsuccessful lookups. Uncertain requests are charged conservatively and force reconciliation. Interrupted reservations are never automatically refunded. No automatic paid retries, purchases, plan changes or spending-limit writes exist.

Request IDs support free `/v1/results/{request_id}` recovery for 30 days. Recovery does not charge the original body's repeated `credits_used`. Cache survives billing-period changes and inventory replacement. Coverage counters, analyzed/unanalyzed filters and new-product priority support incremental analysis over multiple months.

Imports require the TCGplayer Product ID column (numeric IDs or product links) and use the chosen quantity column to count stock for each row. Names and quantities are optional. Every original header and the first row for each normalized Product ID are preserved. A seller CSV's `TCGplayer Id` is a SKU, so it must not be selected as a Product ID column. Legacy SKU imports can still use saved Product ID mappings.

The table shows original CSV columns followed by market columns. Column selections and order save automatically and survive later uploads. Duplicate rows are removed before upload and enforced again on the server across chunks and later updates, keeping the first row rather than adding quantities together. Existing saved sales stay linked to the retained Product ID. Previously hidden headers stay hidden when they return; newly encountered CSV headers are shown automatically. Search includes all original values. The analysis CSV export appends market columns to the original columns, with distinct labels for collisions.

Imported CDN image links display as 64 × 90 px thumbnails without cropping. Clicking a thumbnail opens a larger preview in the app. Thumbnails load lazily and use no API.SH credits. CSV exports keep the original URL values.

All account preferences are stored in the existing D1 workspace record, including the current search, filters, sales dates, sorting, page size, expanded filters, export options, theme, columns, saved views and remembered Product ID column. Each device loads the database settings after sign-in. Older browser-only views and ID-column preferences migrate once; stale local values never override an existing database preference. Rapid view edits are combined into a single lightweight save, also flushed when the page is hidden. Preference saves replace only the changed fields atomically, so unrelated saves do not erase each other. They do not scan the inventory or call API.SH. Browser theme storage is only a first-paint cache; authentication tokens remain in per-tab session storage.

Only the explicit **Pull Sales History** action starts a lookup after the credit estimate. It retrieves full available history for the inventory, or the explicitly selected rows, independently of the table's date filter. Choose only missing products to add analysis without refreshing saved products, or pull new data for all products in scope. The estimate shows the maximum API.SH credits before confirmation. Failed Product IDs remain available from the inventory page.

The table appends quantities sold, sales coverage and available history dates. It has no generated price, fee, profitability, valuation or listing metrics. Original CSV columns remain intact. Product-only rows combine counts across all returned variants; legacy SKU rows match their exact variant.

After pulling, From/To controls recalculate Units sold using saved bucket dates. Enable **Avg. Daily Sold** in Columns to divide that total by the number of calendar days, including both endpoints, rounded down. The column displays **Choose Date Range** until both dates are selected. Sorting, numeric filters, charts and analysis CSV exports use the selected dates without provider calls. Annual buckets are reported as whole weeks. New products show No Data until sales history is pulled. A reported zero is zero. Repeated pulls replace matching bucket dates and preserve older saved annual buckets. Older cached history is readable without a paid refresh.

**Replace CSV** replaces the active inventory with the uploaded list. **Update CSV** adds new cards, updates matching cards, and keeps existing cards absent from the upload. Saved sales history stays tied to each Product ID, including products absent from the new list. Their history reappears when those products are added again.

## Tournament Demand

Open **Tournament Demand** from the workspace navigation and use **Upload Tournament CSV** to select its own input file. The file needs card names, sets or set codes, and collector numbers. Rows tagged `listed` in the Tag or Tags column start in the Listed view and are excluded from comparisons. Check a row to list it, or uncheck it in Listed to return it to Unlisted. Replacing the CSV starts with the rows and tags in the new file. Cached tournament decklists can still be reused. **Refresh Decklists and Analyze** checks completed Pokémon TCG Standard tournaments from the last 30 days and fetches missing or stale standings. **Compare Using Cached Decklists** uses the decklists already saved in this browser, with no tournament-list or standings requests. Both options use the last 30 days and check the current card catalog. During a tournament rate-limit pause, the page shows how many decklists are already available and can compare the CSV with those decklists while the refresh waits. The default minimum is 32 participants. The app verifies printings and shared playable card IDs against Limitless's current Standard catalog.

The tournament CSV, last successful analysis, decklists and view settings are saved to this browser. Reopening the page restores them locally. Limitless permits 50 tournament requests per five minutes in the current anonymous window, so a first analysis can pause and resume when the API reports its reset. Completed standings are reused on later runs. The ranked and original-format CSV downloads use the saved comparison.

## TCG Management

**Refresh Inventory** requests active Pokémon and Pokémon Japan listings for the Seller Key saved in **Settings**. Live refresh stays disabled until TCGplayer expressly permits automated access to its undocumented marketplace endpoint. After permission and browser CORS support are verified, the GitHub Pages build reads the `TCGPLAYER_MARKETPLACE_PERMITTED` repository variable. A value of `true` enables the button. Local Vite builds use `VITE_TCGPLAYER_MARKETPLACE_PERMITTED` and the Next entry point uses `NEXT_PUBLIC_TCGPLAYER_MARKETPLACE_PERMITTED`. The browser sends requests directly on click and saves a snapshot after every page and Seller Key check succeeds. The integration uses no backend proxy, Cloudflare data operations, API.SH credits, or background polling. [TCGplayer Terms of Service](https://help.tcgplayer.com/hc/en-us/articles/205004918-Terms-of-Service)

**Refresh Inventory** is the only source of new TCGplayer storefront listings. Existing saved snapshots remain available until a complete refresh succeeds. **Upload SortSwift CSV** accepts the SortSwift TCGplayer export template and recognizes explicit Product ID and SKU ID columns. Mark the file complete if it covers the full SortSwift inventory. The original CSV is saved to your account and cached in this browser. Opening TCG Management checks the account version once and downloads the file if your browser needs it. Existing browser-only CSVs are copied to the account if no shared CSV has been saved. [SortSwift TCGplayer export format](https://sortswift.com/docs/integrations/on-the-new-picklist-how-do-i-export-my-sortswift-inventory-to-list-on-tcgplayer)

Each manual refresh requests at most 50 products per page, with one request active at a time and a pause of at least one second between requests. The browser enforces a 60-second cooldown across tabs after a refresh attempt. A 403 or 429 ends the refresh. When TCGplayer sends an accessible `Retry-After` header with a longer wait, the browser honors it.

Optional **Refresh Market Prices** accepts **ProductsAndPrices.csv** or prices JSON downloaded from TCGCSV for the relevant sets. TCGCSV's daily product prices can distinguish printings and require a Product ID from one of the matched inventory rows. Condition and language are available from the uploaded inventories where provided. Seller-export SKU market prices take precedence. Missing quotes have no numeric substitute. TCGCSV requests that apps use previously downloaded data, so the page imports those files locally. [TCGCSV downloads](https://tcgcsv.com/) · [TCGCSV usage guidelines](https://tcgcsv.com/docs)

Matching uses exact SKUs first, then verified Product IDs with condition, printing, and language. Rows without product identifiers can match on an unambiguous set, collector number, printing, language, and condition. Confirmed missing rows require a complete opposing snapshot and sufficient identity coverage. The storefront search returns product-level market prices. Valuations multiply available prices by listed quantities, and overall differences use listings with both prices. Storefront snapshots, seller settings and column preferences are saved in this browser’s IndexedDB.

## Hosting and privacy

The GitHub Pages build contains client code only. `VITE_API_URL` is the public backend URL. Never put API keys, OAuth client secrets or session-signing secrets in a `VITE_` variable, an Actions build artifact, or source control.

Production backend: `https://tcg-data-api.ejjernigan.workers.dev`. Cloudflare runtime secrets are `API_SH_API_KEY`, `SESSION_SECRET`, `GITHUB_CLIENT_ID`, and `GITHUB_CLIENT_SECRET`. GitHub OAuth callback: `/auth/callback` on that backend. No repository scopes are requested. The backend accepts only the configured numeric GitHub owner ID; signing in with another account does not grant inventory access.

OAuth uses state cookies and PKCE. The frontend receives a one-use, 60-second authorization code bound to its browser verifier, exchanges it for an eight-hour signed session, and keeps that session in tab storage. API routes require that session and reject other web origins. Original API secrets never reach the browser. Public website code does not contain uploaded inventory or cached market responses.

Workers Free was verified before setup. This app uses Workers and D1 only; no R2, paid Worker plan, paid storage, cron job, AI service, or automatic upgrade is configured. Logs and traces are disabled. Free account limits are shared with other Workers. Reaching a free quota stops operations; it does not switch this app to a paid plan. Future account upgrades or provider pricing changes can change these conditions. The `FREE_ONLY` flag is an application deployment guard, not a substitute for keeping the Cloudflare account on its verified Free plan.

D1 Free limits include 5 million rows read and 100,000 rows written per UTC day, including index writes. Large inventory imports may exceed the daily write quota. Imports are staged so an interrupted or failed import does not replace the previous active inventory. The local 50,050-card test validates correctness; it is not a guarantee that the same workload fits within production's free daily quota.

## Build and deployment

- `npm run build:backend` generates the schema bootstrap from migrations and builds the standalone Worker.
- `npm run build:pages` builds `dist/pages`. Set `VITE_API_URL` to the backend URL only.
- `npx tsc --noEmit` and `node --test tests/core.mjs tests/inventory.mjs tests/credits.mjs tests/auth.mjs tests/cloudflare-auth.mjs tests/cloudflare-lifecycle.mjs tests/tournament-demand.mjs tests/tcg-management.mjs` validate imports, column persistence, exports, credits, authentication, request isolation, and data normalization.
- `npm run dev:pages` opens the local static frontend on port 5188.
- `wrangler dev --config cloudflare/wrangler.jsonc --local` runs a separate local backend. Local `.dev.vars` files are ignored by Git.
- `TEST_BACKEND=cloudflare TEST_ORIGIN=http://127.0.0.1:8787 node tests/api-smoke.mjs` checks large imports against the local backend only. It refuses production hosts and non-test inventories.
- Deploy the backend with `wrangler deploy --config cloudflare/wrangler.jsonc` after building. This command preserves server secrets.

GitHub's `CLOUDFLARE_API_URL` repository variable supplies the public URL to the Pages workflow. The workflow deliberately skips private repositories on this GitHub Free setup. Publishing requires the owner's approval to make repository source public. No API.SH secret is needed in GitHub Actions. The old OpenAI-hosted copy was deleted after GitHub Pages and Cloudflare sign-in were verified. The legacy `.openai` manifest is retained only as historical source metadata; do not use it to deploy this app.

## Provider references

- https://api.sh/openapi/tcgplayer.json
- https://api.sh/docs/tcgplayer-price-history
- https://api.sh/docs/tcgplayer-product
- https://api.sh/docs/tcgplayer-listings
- https://api.sh/docs/billing
- https://api.sh/docs#account
- https://api.sh/docs#results
