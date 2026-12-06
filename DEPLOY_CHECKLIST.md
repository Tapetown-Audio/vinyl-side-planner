# Deploy Checklist for `vinylplanner.tapetownstudio.com`

**HUMAN PUBLISH GATE:** Do NOT run live deploy, publish to npm, push to GitHub, or touch Cloudflare / Wix DNS until Rasmus gives explicit approval after visual design review.

Follows the exact same pattern as `prep.tapetownstudio.com`, `sessions.tapetownstudio.com`, and `indielabels.tapetownstudio.com`: an asset-only Cloudflare Worker on account `5424c0e3f10e1e38d1033d320c68ff75`, a Cloudflare for SaaS custom hostname on the `tapetownrecords.com` zone, and one CNAME in the Wix DNS zone of `tapetownstudio.com`.

Never modify the existing `artists-origin.tapetownrecords.com` fallback origin or any existing DNS records.

---

## 1. Local Pre-Deploy Verification

```sh
cd "/Users/tapetown/Documents/Gemini/Tapetown/Tapetown GEO/repos/vinyl-side-planner"
npm test
npm run build
```

Confirm:
- All unit tests in `packages/core/test/vinyl-side-planner.test.js` pass.
- `site/public/core/` is freshly synced from `packages/core/src/`.
- Visual design reviewed locally (`npm run dev` -> `http://127.0.0.1:8789`) across desktop and mobile widths, Vinyl and Cassette modes, Disc SVG visualizer, WAV drop scan, and CSV/MD/TXT cue-sheet export.

---

## 2. Create Cloudflare for SaaS Custom Hostname (`tapetownrecords.com` zone)

In the Cloudflare dashboard (account `5424c0e3f10e1e38d1033d320c68ff75`):
1. Open zone **tapetownrecords.com** -> **SSL/TLS** -> **Custom Hostnames** -> **Add Custom Hostname**.
2. Hostname: `vinylplanner.tapetownstudio.com`
3. Certificate: provided by Cloudflare, **HTTP validation**, default origin server (`artists-origin.tapetownrecords.com`), default minimum TLS.
4. Status starts as `pending` until Step 4's CNAME propagates.

---

## 3. Deploy Cloudflare Worker (`vinyl-side-planner`)

```sh
cd "/Users/tapetown/Documents/Gemini/Tapetown/Tapetown GEO/repos/vinyl-side-planner/site"
npx wrangler whoami   # Confirm account 5424c0e3f10e1e38d1033d320c68ff75
npx wrangler deploy
```

Confirm Wrangler lists route `vinylplanner.tapetownstudio.com/*` on zone `tapetownrecords.com` and the `workers.dev` URL responds `200`.

---

## 4. Add One CNAME in Wix DNS (`tapetownstudio.com`)

1. Take a pre-write JSON snapshot of the Wix DNS zone (`GET https://www.wixapis.com/domains/v1/dns-zones/tapetownstudio.com`).
2. Add one CNAME record:
   - Type: `CNAME`
   - Host: `vinylplanner.tapetownstudio.com`
   - Value: `artists-origin.tapetownrecords.com`
3. Wait 1 to 5 minutes for Cloudflare HTTP DCV SSL certificate issuance to flip to `Active`.

---

## 5. Post-Deploy Checks & Optional GitHub / npm Release

- `curl -I https://vinylplanner.tapetownstudio.com/` -> `HTTP/2 200`
- `curl -I https://vinylplanner.tapetownstudio.com/llms.txt` -> `HTTP/2 200`
- `curl -I https://vinylplanner.tapetownstudio.com/sitemap.xml` -> `HTTP/2 200`
- `curl -I https://vinylplanner.tapetownstudio.com/robots.txt` -> `HTTP/2 200`
- Submit `https://vinylplanner.tapetownstudio.com/sitemap.xml` in Google Search Console (`sc-domain:tapetownstudio.com`) and Bing Webmaster Tools.
- Once approved, push repo to `https://github.com/Tapetown-Audio/vinyl-side-planner` and publish `@tapetown-audio/vinyl-side-planner` (`packages/core/`) to npm.
- Cross-link from `vinylpressing.tapetownstudio.com`, `cassetteduplication.tapetownstudio.com`, and `tapetownstudio.com/online-mastering` after approval.
