# Heʻeia — Mai Uka a i Kai · Community & Haumāna Visual Review Portal

Hosted via GitHub Pages for **Ulu Lāhui Foundation** & **ʻĀina Interactive**:
- **Live Portal:** `https://ulu-lahui-foundation.github.io/heeia-review/`

## What Is Hosted Here
1. **13-Style Visual Comparison Lab (`Shot 01` & `Shot 12B`, `26` `1080p` `24 fps` videos + `39` restyled keyframes)**:
   - Baseline Ranked Top 3: **Cut-Paper Lightbox Diorama**, **Hawaiian Woodblock & `Kapa` Print**, **Architectural Ink & Watercolor**
   - 6 New Craft & Graphic Media: **Woven `Lau Hala` & Quilted `Kapa` Tapestry**, **Backlit Stained-Glass & Sea-Glass Mosaic**, **Carved `Koa` Wood-Relief & Pyrography**, **Volcanic Black-Sand & Mineral Lightbox**, **Mid-Century Silkscreen Serigraph**, **Sculpted Terracotta & Crackle-Glaze Ceramic**
   - Additional Preserved Editions: **Photorealistic 65mm Reference**, **Handcrafted Miniature Stop-Motion**, **Japanese Theatrical Animated Film**, **Herb Kawainui Kāne Living Oil Painting**
2. **Full `2:47` Bilingual Pure-AI Film (`3` `1080p` Web-Streaming Editions + Interactive `.vtt` Captions)**:
   - English Burned-In Cards (`1080p`)
   - `ʻŌlelo Hawaiʻi` Draft Burned-In Cards (`1080p`, flagged for fluent speaker review)
   - Clean Textless Master (`1080p` with live English & `ʻŌlelo Hawaiʻi` `.vtt` subtitle toggle)
3. **Complete 12-Chapter *Mai Uka a i Kai* Storyboard Deck (`39` Full-Film Keyframes) + 13-Style Still Matrix**
4. **Zero-Login Community & Student Review Ballot + Archival `4K` Release Downloads**:
   - Direct `1st` / `2nd` / `3rd` style voting, timecoded shot & `ʻŌlelo Hawaiʻi` review notes, 1-click **Email Ballot**, 1-click **Shareable Ballot Link (`#review=...`)**, 1-click **CSV / JSON Download**, built-in **Classroom Multi-Ballot Rollup**, and pluggable **Google Apps Script / Google Form** live sheet backend (`site-config.js` + `google-apps-script/Code.gs`).

## Connecting a Live Shared Google Sheet (60 Seconds)
1. Create a new Google Sheet -> click **Extensions -> Apps Script**.
2. Paste [`google-apps-script/Code.gs`](google-apps-script/Code.gs) and save.
3. Click **Deploy -> New deployment -> Web app** (*Execute as: Me*, *Who has access: Anyone*).
4. Paste the resulting `https://script.google.com/macros/s/.../exec` URL into `webhookUrl` in [`site-config.js`](site-config.js) and push to `main`.
