# Weekly Shopping Agent: research and plan

For: the FamilyChat Cookbook (meal plan + recipes + Jarvis). Status: PLAN, nothing built yet. Written 13 Dec 2026.

## 1. The job
Chanel's weekly shop should take her about two minutes: open one card, check it, tap Approve. Nobody should have to retype a list, hop between store sites, or hunt for deals.

## 2. What exists today (research)
| Option | What it gives | What it does not give |
|---|---|---|
| **PC Express** (Loblaws, No Frills, Zehrs, Fortinos…) | Biggest Ontario grocer. Loblaw launched a ChatGPT app (Feb 2026) and Google Gemini/AI Mode shopping (Universal Commerce Protocol). You plan in chat, items move into PC Express, you pay there. | No public developer API found. Only Loblaw's own partners (OpenAI, Google) are connected. |
| **Walmart Canada** | Sparky AI assistant launched in Canada Oct 2026 (their own product). Pickup free over about $25. | No public ordering API found. |
| **Instacart** | **Developer Platform API**: we send a shopping list, it returns a link to an Instacart page where the person picks a store, adds to cart and pays. Official, documented, Canada listed as a market. | We get no Instacart prices or data back. Production key needs Instacart's review. Fees run about $4 to $8 per order plus a service fee, so it is often dearer than pickup. |
| **Flipp** (flyer prices) | Weekly flyer deals across Walmart, Superstore, No Frills, FreshCo, Food Basics, Giant Tiger, Fortinos. | No official API. Third-party scrapers exist (Apify), with unverified terms and reliability. |
| **Browser agents** (Claude in Chrome, ChatGPT agent mode) | Can fill a cart on any site while logged in as the shopper; they stop before paying. | Fragile, against some sites' terms (Amazon has asked agents to stop), and every web page is a prompt-injection risk. |

Industry direction (Bain, banks, W3C notes): agents build one cart and **the human confirms the purchase**. Liability for agent mistakes is unsettled, so "agent never pays alone" is the safe design. Our design does exactly that.

**Not verified:** Instacart's Canadian store coverage from their own docs, price matching, PC Optimum points through agent flows, current fees. These need a check with the real apps before we promise anything.

## 3. Where a Family agent beats everything above
Every one of those tools is **one store, with no memory of your family**. We have what they lack: the meal plan, recipes with ingredients, what Chanel actually buys, the family budget (Money tab), calendar (dinner out tonight?), and Jarvis in the chat. So the agent can:
- build the list from the plan, take off what is already in the pantry, add staples that run out;
- compare the **whole basket per store including fees and delivery minimums** (not just single items);
- learn her prices from her own past orders, so it needs no scraping;
- keep a weekly food budget and show savings honestly.

## 4. Targets (checkable)
1. Sunday 5 pm Jarvis posts "Your week's shop is ready: $212 at No Frills, was $247 last week". Reviewing takes under 2 minutes.
2. **Nothing is ever ordered without her tap**, and money always moves inside the store's own checkout, never through us. We never hold a card.
3. Zero retyping: list = this week's meal plan + staples + "running low" items.
4. Per-store totals include fees and minimums, so the cheapest basket is truly cheapest.
5. Every swap is explained ("Ivory bread instead of Wonder: $1.10 cheaper, same size") and one tap reverses it.

## 5. Recommended approach (two layers, safest first)
**Layer A (v1): list, price book, approval card, hand-off.** No store logins, no scraping.
1. Shopping list engine: meal plan (scaled servings) + staples + pantry + manual adds, merged into aisles. (The Groceries list and meal-plan merge already exist; this extends them.)
2. Price book: prices learned from her receipts and orders (photo of receipt, Jarvis reads it) plus flyer deals she chooses to import. Optional flyer feed once we confirm it is allowed.
3. Basket compare: totals per store (No Frills / Walmart / Costco / Instacart) with fees and minimums.
4. **Approval card** in the chat and Planner: items, swaps, per-store totals, budget bar. Buttons: Approve, Change, Skip this week.
5. Hand-off on Approve:
   - **Instacart:** create the shopping-list link through the official API; she lands on a filled cart and pays.
   - **PC Express / Walmart:** open the store's app with the list ready (copy list, search links per item). If Loblaw's ChatGPT/Gemini app allows it, one-tap "continue in PC Express".
6. After the order: she taps "Done", prices from the receipt feed the price book, and savings are tracked.

**Layer B (v2, optional): browser agent on her PC.** Claude in Chrome fills the real cart at PC Express or Walmart while she watches, and stops at "Place order" for her to press. Only after Layer A works, and only on sites where it is allowed and stable.

## 6. Safety (including AI attacks)
- Human approval is a hard rule in code: ordering needs a one-time approval token tied to that exact list and total. A price jump over a limit (say 10%) cancels the approval.
- Spending cap per order and per week; unusual basket (new store, big total) requires a second look.
- Store pages, flyers and product text are **untrusted data**: they can never change the list, the store, the address or the budget. Domain allow-list for anything we fetch.
- No card numbers or store passwords stored by us. Layer B uses her own logged-in browser; nothing is copied.
- Audit log of every suggestion, swap and approval. Kids see no shopping agent.
- Same rules as Jarvis: only Chanel/Morne (adults) can approve.

## 7. Phases
1. **Phase 1 (about 1 week):** list engine from meal plan + pantry + staples; the approval card; budget bar; Jarvis "shop for the week". All free of store integrations.
2. **Phase 2:** price book from receipts; basket compare across stores with fees; swap suggestions.
3. **Phase 3:** Instacart hand-off (apply for production key, test the link in Canada); PC Express/Walmart hand-off links.
4. **Phase 4:** flyer deals (if permitted), "running low" prediction, Sunday auto-prepare, savings report.
5. **Phase 5 (optional):** browser agent on the PC.

## 8. Costs and risks
- Claude calls for the weekly run are small (cents per week); the existing Jarvis budget covers it.
- Biggest risk: store terms and bot detection for anything automated, which is why Layer A uses official links and her own data.
- No Canadian grocer offers a public ordering API today, so a fully automatic one-click order at PC Express or Walmart is not possible yet. Handing a ready basket to the store app is the closest honest option.

## Decisions so far (answers from Morne)
- **Stores:** Walmart, Costco, FreshCo. **Pickup only.** **Budget: $200 a week.** She collects PC Optimum points.
- **Jarvis runs the shop.** Chat is the front door: "do this week's shop", "add oat milk", "why Walmart this week?". Jarvis builds the list, the approval card shows in the chat, and the runner below does the store work.
- **Puppeteer runner chosen (replaces the "optional Layer B").** It makes the agent able to do the whole job and read her real order history.

## The Puppeteer runner (how it works)
- **Where it runs:** on the home Windows PC (the machine that already runs the home-security hub), **not** the VPS (VPS stays for trading bots). It phones home to the database with a token, like the home hub, so no inbound ports are opened.
- **Her logins:** Chanel signs in to Walmart and FreshCo once, herself, in the runner's own Chrome window. The login stays in that browser profile. I never type or see her passwords, and we store no card details; the card stays saved at the store.
- **What it does each week:**
  1. Reads her **order history** at each store to learn what she really buys and what it cost (this builds the price book from real data).
  2. Searches each list item, picks the matching size/brand, reads the real price and pickup slot.
  3. Fills the pickup cart at the cheapest store for the basket (fees and minimums included), within the $200 budget.
  4. Takes screenshots and a cart summary, then **stops before "Place order"**.
  5. Posts the approval card in FamilyChat. She taps Approve (or Change / Skip).
  6. **Final click:** phase 1 she presses Place order herself on the PC or in the store app. Later, if she wants, the runner presses it **only if** the total is unchanged (or within a few percent) and under her cap.
- **Costco:** mostly an in-warehouse bulk run, so the agent makes a "Costco list" (bulk items that are cheaper per unit) rather than a weekly pickup order, unless costco.ca allows pickup for her items.
- **PC Optimum:** points are earned at Loblaw banners (Loblaws, No Frills, Shoppers); FreshCo is a Sobeys store so I expect it earns Scene+ instead. To confirm with Chanel. If points matter, we add No Frills pickup as a fourth store.

## Honest risks of Puppeteer
- **Store terms and bot detection:** Walmart and the big grocers can block automated browsers; Amazon has already asked agents to identify themselves. Mitigation: real Chrome with her own profile, human-paced clicks, once a week, low volume. Fallback if a store blocks us: the plan's list-and-links hand-off (Layer A). There is a small risk the store flags or locks her account.
- **Pages are untrusted:** product text or banners could try to trick the agent. The runner only follows our own list and checks results against it; page text never changes the list, store, address or budget.
- **Breakage:** store sites change; the runner needs maintenance, and a health check posts to Jarvis if a store stops working.
- **I can build and test the runner end to end,** but real logins and real orders need Chanel at the PC for the first run.

## Build order (updated)
1. Shopping list engine + budget bar + Jarvis tools (works without any store).
2. Runner skeleton on the home PC: Chrome profile, one store (Walmart), read history, fill cart, stop before payment.
3. Approval card, price book from history, second store (FreshCo), basket comparison.
4. Costco bulk list; optional auto "Place order" with guards; Sunday auto-run; savings report.

## Still to confirm with Chanel
1. Does she shop weekly on a fixed day, and which pickup day/time?
2. Should staples (milk, bread, eggs) be added automatically each week?
3. Is the home PC on and signed in most days (the runner needs it)?
4. Any brand/dietary rules (no peanuts, store brand is fine, organic only for some items)?

## Sources
- [Instacart Developer Platform: create shopping list page](https://docs.instacart.com/developer_platform_api/api/products/create_shopping_list_page)
- [Instacart Developer Platform: approval process](https://docs.instacart.com/developer_platform_api/guide/concepts/launch_activities/approval_process)
- [Instacart developers (Canada)](https://company.instacart.ca/business/developers)
- [Loblaw and OpenAI: PC Express in ChatGPT (CP24)](https://www.cp24.com/news/canada/2026/02/12/loblaw-and-openai-partner-to-integrate-pc-express-into-chatgpt/)
- [Loblaw with Google AI Mode and Gemini (BNN Bloomberg)](https://www.bnnbloomberg.ca/business/artificial-intelligence/2026/02/19/loblaw-partners-with-google-to-allow-customers-to-shop-through-ai-mode-and-gemini/)
- [Walmart Canada launches Sparky (CP24)](https://www.cp24.com/news/money/2026/10/30/walmart-canada-launches-ai-shopping-assistant-sparky/)
- [Universal Commerce Protocol (Google developers)](https://developers.google.com/universal-commerce-protocol)
- [Bain: online grocery pricing for humans and bots](https://www.bain.com/tr/insights/online-grocery-pricing-for-both-humans-and-bots/)
- [AI shopping agents: liability and authorization risks (Bloomberg Law)](https://news.bloomberglaw.com/banking-law/ai-shopping-agents-pose-novel-liability-authorization-risks)
- [Flipp flyer scraping options (Apify)](https://apify.com/sunny_eternity/canada-grocery-price-comparison)
