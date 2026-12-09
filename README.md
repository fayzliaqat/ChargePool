# ChargePool

Pick an EV charger in Lahore, approve a rate, and follow the test payment from deposit to bill, payouts and refund. ChargePool uses Solidity for the settlement rules and a React dashboard for running the charging demo.

Semester project for **IT461 — Blockchain Technology and Applications, A1**, University of Management and Technology, Lahore.

[Visit the landing page](https://chargepool.vercel.app/) · [Run locally](#run-locally) · [Demo screenshots](#demo-screenshots)

## Landing page

![ChargePool homepage with an illustrated EV at a charging station](docs/screenshots/landing-hero.webp)

![The bill review chapter showing electricity and service charges](docs/screenshots/landing-workflow.webp)

![The landing page explaining how the charging bill, payouts and refund add up](docs/screenshots/landing-settlement.webp)

## Run locally

Install **Node.js 22 or 24** with npm.

```bash
git clone https://github.com/fayzliaqat/ChargePool.git
cd ChargePool
npm ci
npm start
```

Open **http://127.0.0.1:4173** and choose **Follow a payment** to see the four diagrams. Choose **Open demo** to use the dashboard at **http://127.0.0.1:4173/demo/**. The start script builds both pages, starts Hardhat, deploys the contracts and gives the driver 10,000 demo credits. A browser wallet and API key are unnecessary. Stop the app with Ctrl+C. Restarting starts a fresh chain. Set `CHARGEPOOL_PORT` or `CHARGEPOOL_RPC_PORT` to change the ports.

The local server signs using Hardhat development accounts. The dashboard switches roles by calling those separate accounts. The server and RPC bind to loopback because anyone who can reach the demo adapter can exercise its wallet roles and advance the clock. Run this setup on your own machine.

## Deploy on Render Free and Vercel

Vercel serves the public landing page. **Open demo** redirects the browser to Render, where the React dashboard and Express API share one origin. Render runs a single private Hardhat RPC on `127.0.0.1` and creates both station ledgers before the service becomes ready.

1. **Render** — Connect GitHub and import this repository from **New → Blueprint**. Select branch `main` and apply [`render.yaml`](render.yaml). When prompted, enter a strong, unique `DEMO_PASSWORD` in Render. Configure the repository connection to allow access to the private repo if the GitHub authorization screen asks.
2. If you create the service manually instead, use **New → Web Service**. Choose **Node**, branch `main`, root directory blank, and instance type **Free**. Use the settings below.
3. Wait for Render to go live. Open its **actual service URL** with `/healthz` appended. Expected response is `{"status":"ok"}`. Open `/demo/`, enter the demo password, and check that the two stations load. On first access, a free service may need time to wake.
4. **Vercel** — In your existing Vercel project, set **Settings → Environment Variables → `RENDER_DEMO_URL`** to the HTTPS origin copied from Render. Use the origin only, without `/demo/`. Add it to **Production**, and to **Preview** if you want preview deployments to open the demo. Use the **Vite** preset and root directory blank. [`vercel.json`](vercel.json) sets the build command to `npm run build:vercel` and output directory to `dist`. Remove conflicting dashboard overrides and redeploy the latest `main`.
5. Open the Vercel landing page and choose **Open demo**. It should redirect to the Render password form and then open both stations. Keep the demo password on Render and share it separately with authorized demo users.

| Render setting | Value |
|---|---|
| Build command | `npm ci --include=dev --no-audit --no-fund && npm run compile && npm run build` |
| Start command | `npm run start:cloud` |
| Health check path | `/healthz` |
| `NODE_VERSION` | `22.22.0` |
| `DEMO_PASSWORD` | Required secret, stored only on Render |
| `PORT` / `RENDER_EXTERNAL_URL` | Set automatically by Render |
| `DEMO_ORIGIN` | Optional HTTPS origin of your Render custom domain. Leave unset when using the default Render URL. |

Vercel only needs `RENDER_DEMO_URL`. It does not need the password, a blockchain URL or any wallet keys.

Both stations use demo credits. The hosted password gives access to the shared demo roles. Login sessions expire after six hours or on a server restart. On a Render Free restart, redeploy or idle spin-down, both ledgers and receipt batches start fresh and the driver receives 10,000 credits per station again. The start command uses the build output and contract artifacts, so it skips rebuilding at startup. See [Render's Free service behavior](https://render.com/docs/free) and [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite).

## Choose a station

| Setup | Example energy rate | Example service fee |
|---|---:|---:|
| Aramco Charging Station, Johar Town | 50 credits/kWh | 2 credits/min |
| House No. 595, Sector A1 | 60 credits/kWh | 2 credits/min |

Use the picker above the dashboard. Each station has its own local contracts, rates, sessions, payouts and receipt batches. To edit the home price, select **House No. 595 → Rates**. Updates apply to future sessions at that station. For a 6 kWh, 60-minute charge from a 600-credit deposit, the Aramco example bills **420** and refunds **180**. The example home bills **480** and refunds **120**. Both setups share the local chain clock.

The Aramco label refers to the [Johar Town retail site listed by OGRA](https://www.ogra.org.pk/download/13162#page=3). The charging hardware and rates are simulator settings. The home address and nearby landmark are fictional examples.

## Walkthrough

Use Aramco for the numbers in this walkthrough.

1. Under **Sessions**, accept rate plan 1 and set aside a deposit of 600 credits. The wallet signs the agreed terms before the contract takes the deposit.
2. Send a reading of 6,000 Wh over 60 minutes. The bill is 420 credits. End the review period and settle.
3. Fund a second session. Use the unchecked-reading option to submit 20,000 Wh over 60 minutes. The 1,120-credit bill exceeds the deposit, so the contract holds it for review. Resolve it at 3,000 Wh over 30 minutes for 210 credits. You can also dispute a normal reading during review or advance to the dispute deadline and release the deposit.
4. Under **Partners**, request 10 credits from the repair fund. The charger owner's request counts as one approval. Approve as the parking host, allocate the payment, then withdraw it from the vendor wallet.
5. Under **Audit**, publish the batch of two settled receipts. Verify the selected receipt, then check the altered receipt. The unchanged receipt passes and a one-Wh edit fails. Download receipt JSON for inspection.
6. Under **Rates**, publish a new rate. Previously funded sessions keep the rates they accepted. To test a missing reading, open a new session, advance to expiry and release the deposit. Withdraw the refund from the driver wallet panel.

### Example allocation

| Line | Credits | Calculation |
|---|---:|---|
| Deposit | 600 | Signed by the driver |
| Energy reimbursement | 300 | 6 kWh × 50 credits |
| Platform commission | 12 | 10% of the 120-credit service fee |
| Maintenance reserve | 18 | 15% of the same service fee |
| Charger owner | 54 | 60% of the 90-credit remaining service fee |
| Parking host | 36 | Remaining 40% |
| Driver refund | 180 | 600 less the 420-credit bill |

Token calculations use integers with 18 decimal places. The final partner receives any rounding remainder. The contract reconciles funds across active escrow, claimable balances and the reserve. A reserve payout transfers an entitlement from the reserve to the vendor's claimable balance. The token moves when that wallet withdraws.

At a home charging site, one host may provide the charger, parking space and electricity. In the example above, those three roles account for 390 credits in total. The demo pays separate wallets so each share and each repair approval can be tested independently.

## Implementation

| Component | Responsibility |
|---|---|
| `contracts/ChargePool.sol` | Tariffs, signed agreements, escrow, settlement, disputes, claims, maintenance approvals and receipt roots |
| `contracts/TestCredit.sol` | Local ERC-20 test credits (CPT) |
| `server/app.cjs` | Local wallet adapter, metering simulator, contract reads and transaction submission |
| `server/evidence.cjs` | Receipt encoding, Keccak-256 hashing and sorted-pair Merkle proofs |
| `src/` | React pages for sessions, partners, audit and tariffs |
| `index.html` | Homepage copy, story chapters and links into the dashboard |
| `src/story-timeline.js` | Desktop and mobile pacing for the four diagrams |
| `docs/style-tile.html` | Editable visual reference using the site's shared tokens |
| `data/station.json`, `data/home-station.json` | Draft rate and charger settings for the two demo stations |
| `test/` | Hardhat contract tests |
| `scripts/browser-check.cjs` | Playwright walkthrough and screenshot capture |

Receipts use the compact JSON encoding of a fixed six-element array: format string, session ID, lowercase driver address, tariff version, Wh and minutes. The JSON export wraps that array and its hash. Build a leaf by hashing the UTF-8 bytes of the compact array itself. Leaf pairs are sorted before hashing. An unmatched node is promoted to the next level. Settled readings and receipt hashes are read back from the contract, while local batch manifests provide the leaf lists and siblings.

The meter operator submits a reading and the resolver may accept corrected units within the submitted reading and prepaid budget. An unreported session expires after one day. A submitted reading has a one-day review window before settlement. A dispute grants the resolver two days, after which anyone can release the full deposit back to the driver. The UI's clock controls shorten these waits during a demonstration.

### Course coverage

| Topic | Where to demonstrate it |
|---|---|
| Blocks and transactions | Audit shows the local block, parent hash, chain ID and contract events with transaction hashes. |
| Digital signatures | EIP-712 binds the driver, tariff, deposit, deadline and session ID to this chain and contract. The unique session ID blocks reuse. |
| Hash functions and Merkle trees | Verify a settled receipt against the published root. Change one Wh and rerun the proof. |
| Smart contracts and security | Role checks, integer allocations, idempotence through state transitions, distinct approvals, and withdrawals that clear balances before transferring. |
| DApps | React drives ethers calls through the local wallet adapter and reads the resulting ledger. |
| Consensus and platforms | Hardhat mines local blocks. Ethereum mainnet validators use proof of stake. The two partner approvals govern spending from the business reserve. |

The station and rates are demonstration fixtures. Demo credits have no monetary value. Meter input comes from the authorized simulator. Hash verification checks that the receipt matches the saved record. Field metering, payment processing, live charger control and public-chain deployment are outside the tested scope.

## Verification

```bash
npm test
```

For the browser check, start a fresh instance with `npm start` in one terminal and run the following from another:

```bash
npx playwright install chromium
npm run test:browser
```

Add `-- --screenshots` to the second command to recapture images in `docs/screenshots`. The check creates sessions and changes local chain state.

Run `node scripts/story-check.cjs` against the running app to check the homepage, scroll chapters, navigation and failure fallbacks without changing the ledger.

To test the hosted settings locally, run `npm run compile`, `npm run build`, then `npm run test:cloud` after installing Playwright Chromium. The cloud check starts a separate service, runs the full password-protected browser workflow, then restarts it and checks fresh wallets and credits.

## Demo screenshots

![ChargePool station picker showing the Aramco station and example home charger](docs/screenshots/07-station-picker.png)

![A funded charging session](docs/screenshots/01-funded-session.png)

![On-chain settlement and driver refund](docs/screenshots/02-settled-session.png)

![Partner balances and approved maintenance payout](docs/screenshots/03-partner-payout.png)

![A valid Merkle proof for a settled receipt](docs/screenshots/04-merkle-verification.png)

![The same proof rejecting an altered reading](docs/screenshots/05-altered-receipt.png)

![The example home station showing its own rates and settled balance](docs/screenshots/06-home-charging.png)

[Mobile view of the home charger](docs/screenshots/08-home-mobile.png)

## Technical references

- [EIP-712 typed structured data signing](https://eips.ethereum.org/EIPS/eip-712)
- [OpenZeppelin Contracts cryptography utilities](https://docs.openzeppelin.com/contracts/5.x/api/utils/cryptography)
- [Hardhat Network reference](https://v2.hardhat.org/hardhat-network/docs/reference)
- [ethers signing guide](https://docs.ethers.org/v6/cookbook/signing/)
- [Ethereum proof of stake](https://ethereum.org/en/developers/docs/consensus-mechanisms/pos/)
