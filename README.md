# MegaRace

## Local multiplayer on the same Wi-Fi

Free races ke liye wallet optional hai. Har player alag browser profile ya device use kare.

### Host Mac

Node.js 22.13+ aur OpenSSL 3+ ke saath project directory se start karein.

```bash
cd "/Users/megatopia/Desktop/Web3 Typing Site/MegaRace"
npm run lan
```

[Local arena](http://127.0.0.1:4182/) kholein. **Local multiplayer → Download join file** se latest `MegaRace-Join.cjs` milegi. Project directory mein bhi ye file generate hoti hai. Sirf ye file players ko share karein. Host Mac awake rakhein.

### Other computers

1. Host Mac aur sab computers same private Wi-Fi par rakhein. Host par npm run lan command chalti rehni chahiye.
2. Har doosre computer par Node.js 22.13+ install hona chahiye. Sirf apne trusted host ki MegaRace-Join.cjs file use karein. Project folder ya secrets ki zarurat nahi hai.
3. File wale folder mein Terminal ya PowerShell kholein. Ye command chalayein.

   node MegaRace-Join.cjs

4. Connected to the race host aane par browser mein http://127.0.0.1:4182/ kholein. Terminal khula rakhein.
5. Wallet history dekhne ke liye Solana wallet se sign in kar sakte hain. Sirf one-time login message approve karein. Private key, recovery phrase ya SOL transfer ki zarurat nahi hai.
6. Wallet use kar rahe hain toh har player apna alag account use kare. Dono same network par Find free race dabayein. Ya ek player Create free invite dabakar link doosre ko bheje.
7. Test ke baad Ctrl+C se join file band karein.

Connection fail ho toh host se latest join file lein. Host ka Wi-Fi address ya certificate badalne par purani file kaam nahi karegi. Guest Wi-Fi aur kuch hotspots par devices aapas mein connect nahi kar sakte. Is case mein doosra trusted Wi-Fi use karein.

Host ek private Wi-Fi IPv4 interface par TCP 4183 use karta hai. Har computer ka local player 127.0.0.1 port 4182 par bind hota hai. Host ka public TLS certificate join file mein pin hota hai. System trust settings badalne ki zarurat nahi hai. Agar Mac par multiple interfaces hain toh `MEGARACE_LAN_IP` mein actual Wi-Fi IPv4 set karein. LAN par free races aur Mainnet wallet reads enabled hain. Devnet sponsor aur owner transfer service alag rehte hain. LAN ka isolated session aur history `.local/lan/arena.sqlite` mein rehte hain. Credentials, database aur `.local` directory share mat karein.

## Owner-only Mainnet transfer test on port 4181

Ye alag local tool aapke do Phantom accounts ke beech real SOL send aur manually return karne ke liye hai. Races, demo credits aur Devnet isse alag hain. Port 4179 aur 4180 par Mainnet read-only rehta hai.

1. Phantom extension wale Chrome profile mein do alag, pehle se funded low-balance Solana accounts choose karein. Account menu mein Sender aur MegaRace Site Test labels rakh sakte hain. Zaroorat padne par doosra account Phantom mein khud banayein. Dono ke Solana receive addresses match karein. Recovery phrase ya private key kabhi enter na karein.
2. Project folder mein commands run karein. Pehli command sirf ek baar chahiye. Agar server pehle se chal raha hai toh last command skip karein.

   ```bash
   cd "/Users/megatopia/Desktop/Web3 Typing Site/MegaRace"
   npm run mainnet:wallet-setup
   npm run mainnet:wallet-info
   npm run mainnet:transfer-test
   ```

3. [Local transfer test](http://127.0.0.1:4181/) kholein. Existing page par **Load saved accounts** dabayein. Dono addresses aur Mainnet status check karein. **Start dry run** ke liye 1 se 100,000 lamports (maximum 0.0001 SOL) choose karein. Test start karne par amount lock ho jaata hai.
4. **Connect Phantom** dabayein. Sender select karke **Verify Sender** se readable message sign karein. Phantom account switch karke **Verify MegaRace Site Test** karein. Zaroorat ho toh **Reconnect selected account** use karein. Message signatures SOL transfer nahi karti. Session expire ya server restart ke baad proofs dobara chahiye ho sakte hain.
5. Sender par wapas aakar **Simulate transfer** dabayein. Yahan rukne par SOL move nahi hota. Address, fee aur balance changes carefully check karein. Real test ke liye checkbox, phir **Send real SOL to my site test wallet**, phir Phantom mein transaction details verify karke khud approve karein.
6. Pehli receipt finalized hone par site account select karein. Phir se **Simulate transfer** aur review karein. **Return test amount** par click karke alag approval dein. Original principal Sender ko lautega. Har leg mein paying wallet apni network fee deta hai. Failed on-chain attempt par bhi fee lag sakti hai. Maximum fee 10,000 lamports per attempt hai. Dono receipts Explorer par dekh sakte hain.

**Recovery** — Pending ya uncertain status mein manually dobara send mat karein. Page refresh karein ya isi folder se transfer server restart karein. Signed transaction ko tool automatically resubmit nahi karta. Rejected approval ke baad blockhash expire aur history verify hone mein kuch waqt lag sakta hai. History incomplete ya conflicting hone par tool locked rehta hai. Outbound finalized aur return pending ho toh sirf return resolve karein. Agar funds manually move kiye hain toh tool se dobara return approve mat karein.

**Local files** — Finder mein Command + Shift + G se `npm run mainnet:wallet-info` ka printed path kholein. `.local/mainnet-test-wallets.json` mein sirf public addresses hain. Keys Phantom mein rehti hain. `.local/mainnet-transfer.sqlite` mein test metadata aur receipts hain. In files ko pending transfer ke dauran move, delete ya replace mat karein. Existing setup overwrite nahi hota. Ye server sirf dedicated Helius Mainnet primary use karta hai. Proxy, tunnel aur production hosting disabled rakhein. Test ke baad Terminal mein Ctrl+C se server band karein.

**Verification** — `npm run security:check` mock RPC aur generated test wallets use karta hai. `npm run mainnet:check` read-only connectivity check karta hai. Live test complete tab hai jab dono matching Mainnet receipts verified aur finalized hon.

## Local Mainnet test

Mac par Helius ka existing `.env.mainnet` configuration use karne ke liye

```bash
cd "/Users/megatopia/Desktop/Web3 Typing Site/MegaRace"
npm run mainnet:local
```

[Local Mainnet](http://localhost:4180/?network=mainnet) par **Mainnet verified** ke saath latest checked slot dikhega. **Connect wallet** se Phantom mein sirf login message sign karein. Address, SOL balance, recent finalized history aur Explorer links check karein. Real SOL transfer ka prompt aaye to reject karein.

- **Mainnet** mein read-only Solana data aur free races hain. App local hai, RPC requests real network se data leti hain.
- **Try demo credits** ek alag local simulation kholta hai. Ek browser profile se **Create demo invite** dabayein aur link doosri profile mein kholein. Ya same credits ke saath dono profiles se **Find demo race** karein. Wallet ki zaroorat nahi hai.
- Dono players 100 demo credits confirm karein. Winner ke liye 160 aur site ke liye 40 credits ka example dikhega. Sirf ek confirmation ke baad leave karke refund preview check karein. Demo amounts sirf room counters hain. Koi balance debit, transferable credit ya blockchain transaction nahi banti.
- **Back to Mainnet** real wallet reads par laata hai. Original app `npm start` par port 4179 use karti hai. Test port 4180 sirf loopback par bind hota hai aur alag cookie aur `.local/mainnet-local.sqlite` use karta hai. Devnet sponsor, Devnet worker aur production database is launcher mein load nahi hote.

## Local website kaise chalayein

Is Mac par **Free Play**, **Solana Devnet** aur **Solana Mainnet** header se select hote hain. Default Free Play hai. Mainnet par wallet read-only hai. Random, friend aur practice races free hain. SOL deposit, pooled entry, commission, transfer aur cash prize ka koi Mainnet endpoint nahi hai.

Agar purana server 4179 par chal raha hai, pehle uske terminal mein Ctrl+C dabayein. Project ki existing environment files ko waise hi rakhein. Node.js 24 recommended hai. Minimum 22.13 hai.

```bash
cd "/Users/megatopia/Desktop/Web3 Typing Site/MegaRace"
npm run build
npm start
```

[Mainnet arena kholein](http://localhost:4179/?network=mainnet). Purane tab ko reload karein. Nayi machine ya fresh checkout par build se pehle `npm ci --include=dev` run karein. Existing Mac ki dependencies pehle hi install hain. `npm run dev` build karke watch mode mein server chalata hai. Standalone `MegaRace.html` sirf offline practice ke liye hai.

### Wallet aur Mainnet

1. Header mein **Solana Mainnet** choose karein. **Mainnet wallet · Read-only** ke saath **Free race** selected hoga. Devnet enabled ho toh **Test SOL race · Devnet** se amount choose karke Devnet par switch kar sakte hain.
2. Balance dekhne ke liye wallet se sign in karein. Site origin, wallet address, selected network, expiry aur one-time code padhein. Sirf readable login message approve karein. Agar Mainnet par transfer ya transaction approval dikhe, reject karke investigate karein.
3. Header mein shortened address par click karein. Full address copy kar sakte hain. Har enabled network ka apna balance aur refresh time hai. Balance card select karne se neeche usi network ki latest 10 finalized transaction signatures, status aur Explorer links aate hain. Devnet ka **test SOL** cash value nahi rakhta. In balances ko kabhi joda nahi jata.
4. Refresh, account change aur disconnect test karein. Account change par dubara sign-in zaroori hai. Purane verified wallet results same address se sign-in karne par milenge. Pre-upgrade wallet sessions bhi dobara sign-in mangenge.
5. Do independent browser profiles kholein. Mainnet par ek mein **Create free invite** use karein. Doosre mein link kholkar **Join race** dabayein. Same passage, countdown, progress, page refresh aur result check karein. Phir dono profiles se **Find free race** try karein. Free races guest ke taur par bhi khel sakte hain.
6. Free Play select karke alag history verify karein. Active race pehle leave ya finish karein. Pending Devnet deposit ya settlement ho to uska final result aane dein. Purani signature ki jagah manually koi transfer na karein.

### RPC setup aur commands

Local Mainnet read checks public Solana endpoint par bina credentials chal sakte hain. Provider rate limits laga sakta hai. Dedicated Helius Mainnet ke liye apne Helius dashboard se **Mainnet HTTPS RPC URL** copy karein. URL mein key hoti hai. Ise sirf hidden local terminal prompt mein paste karein. Chat, browser JavaScript, screenshots aur Git mein share na karein.

```bash
npm run mainnet:helius
npm run mainnet:check
```

Setup genesis aur health verify karke owner-only `.env.mainnet` banata hai. Existing endpoint overwrite nahi hota. Server restart karein. Devnet ki `.env.devnet`, `.env.rpc`, sponsor aur nonce accounts ko reuse ya regenerate karne ki Mainnet ke liye zaroorat nahi hai.

```bash
npm test
npm run security:check
npm run build
npm audit
npm run mainnet:check
npm run devnet:check
```

Last command ke liye local SQLite mein previous Devnet deposits hone chahiye. Dono network checks read-only hain. `security:check` targeted regression tests chalata hai. Independent security review alag se zaroori hai.

### Configuration

Server environment sabse pehle apply hota hai. Uske baad `.env.rpc`, `.env`, `.env.devnet` aur `.env.mainnet` missing values fill karti hain. Ek hi variable multiple files mein rakhne se pehla value effective hota hai. `.env.example` production template hai. Use existing local environment par copy na karein.

| Setting | Value aur purpose |
| --- | --- |
| `MEGARACE_DEFAULT_NETWORK` | `free`, `devnet` ya `mainnet`. Sirf enabled network valid hai. |
| `MEGARACE_MAINNET_ENABLED` | Local default true. Production template false. Production mein Mainnet ke liye true aur dedicated URL dono set karein. Flag omit karne par production mein configured URL se enable hota hai. |
| `MEGARACE_MAINNET_READ_ONLY` | Hamesha `true`. False startup reject karta hai. Mainnet signing keys ka support nahi hai. |
| `MEGARACE_MAINNET_RPC_URL` | Dedicated server-only HTTPS RPC. Production mein Mainnet enable karne ke liye required. |
| `MEGARACE_MAINNET_RPC_FALLBACK_URL` | Optional separate Mainnet HTTPS backup. |
| `MEGARACE_DEVNET_ENABLED` | Existing sponsor se local auto-enable. Mainnet-only hosted instance mein `false`. |
| `MEGARACE_DEVNET_SEED` | Existing test sponsor ka secret. Sirf Devnet test economy ke liye. Iska offline backup rakhein. |
| `MEGARACE_DEVNET_RPC_URL`, `MEGARACE_DEVNET_RPC_FALLBACK_URL` | Separate Devnet URLs. Devnet ka public endpoint default fallback hai. |
| `MEGARACE_ORIGIN` | Production mein exact HTTPS origin, jaise `https://race.example.com`. Trailing slash ya subpath mat lagayein. Local default localhost ya 127.0.0.1 par hai. |
| `NODE_ENV`, `PORT` | Production mein `production` aur platform ka assigned port. Local port default 4179. |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | Production MySQL settings. Local DB_NAME absent ho to persistent SQLite use hoti hai. |
| `MEGARACE_TRACE` | Default `false`. Temporary `true` ya `1` par structured timing aur error diagnostics. |
| `MEGARACE_MAINTENANCE` | `true` se new races aur joins pause. Existing races, reads aur reconciliation continue kar sakte hain. |
| `MEGARACE_TRUST_LOOPBACK_PROXY` | Default false. Sirf tab true jab trusted loopback proxy client forwarding headers sanitize karta ho aur direct server access blocked ho. |

## Architecture aur safety

- `server/networks.mjs` startup policy ka source hai. Express session selected network rakhta hai. Client body, query aur invite hints ko validate karta hai. Stale tab ki mismatched requests reject hoti hain. Network switch par cached dashboard aur history responses invalidate hote hain.
- `server/wallet-rpc.mjs` mein independent per-cluster read clients hain. Allowed calls genesis, health, slot, height, balance aur recent signatures tak limited hain. Provider par pehle genesis verify hota hai. Mismatch quarantine hota hai. Har fallback ka separate check hai. HTTPS requests redirect follow nahi karti. Server-side fetch connections reuse karta hai. Simultaneous identical reads merge hote hain. Timeout 12 s per RPC, identity cache 60 s aur health cache 15 s hai. Error par backoff, jitter aur Retry-After apply hote hain. RPC outage par free races playable rehti hain.
- `@wallet-standard/app` compatible Solana message signers discover karta hai. `solana:signMessage` aur injected Phantom fallback se exact server challenge sign hota hai. Canonical message mein domain, wallet, network, 5-minute expiry aur unique nonce hai. Server Node crypto se Ed25519 signature check karke nonce consume aur cookie rotate karta hai. Session token ka hash database mein rehta hai. Cookie HttpOnly, SameSite=Lax, 7-day expiry aur production Secure use karti hai. Disconnect session revoke karta hai. Wallet Standard chains supported networks batati hain. Phantom ka active UI setting har provider expose nahi karta. Chain identity server RPC se verify hoti hai.
- Sign-In With Solana ka native `solana:signIn` flow evaluate kiya gaya. Existing message-only flow dono Phantom interfaces par same bytes verify karta hai. Native SIWS implement nahi hua. Mainnet par transaction serialization ki zaroorat nahi hai. Solana Kit migration ko existing Devnet durable nonce verification se alag rakha gaya hai.
- `server/races.mjs` mein server clock, per-room network, serialized queue, ordered input history aur result uniqueness enforce hoti hai. Paste aur drop UI mein disabled hain. Inconsistent prefixes aur implausible instant completion bursts reject hote hain. Server timings, sample counts, maximum batch aur unusual finishes room state mein record hote hain. High WPM alone disqualification nahi hai. Realistically timed automation ko fully detect karne ki guarantee nahi hai. Browser refresh last server-acknowledged keys recover karta hai. Unsent characters dobara type karne pad sakte hain.
- Devnet signer, reconciliation worker aur vault access Devnet service tak limited hain. Server compromise se Devnet sponsor aur derived test vaults risk mein hain. Mainnet private key, custody, signed transaction, paid entry, payout, commission, refund ya broadcast yahan available nahi hai. Real-money feature ke liye documented legal authorization, independent security review, separately designed code aur explicit release approval chahiye.
- HTTPS same-origin restrictions, JSON POSTs, security headers, parameterized database queries aur per-process IP limits apply hote hain. Multiple server instances ke liye shared rate limiter aur trusted proxy configuration validate karein. Logs mein secret values, signed transactions, cookies ya arbitrary wallet errors mat bhejein. RPC provider connected public address dekh sakta hai. Stored gameplay input aur wallet history ki access restrict karein.

### Database aur rollback

`server/store.mjs` startup par additive idempotent migrations run karta hai. `race_networks.room_id` primary key hai. Isi ke through room, result aur existing Devnet receipts ka network resolve hota hai. Old payment rooms aur `dev-*` modes Devnet mein map hote hain. Other legacy rooms Free Play mein map hote hain. Existing mappings preserve hote hain. `app_sessions` ka separate primary key aur expiry index hai. Driver, room queue aur history indexes add hue hain. Existing payment JSON aur unique payment per room preserve hoti hai. Public Mainnet transfer history RPC se read hoti hai. Uski local financial ledger nahi banti.

Local verified pre-migration backup `.local/before-network-migration.sqlite` private hai. Ise deploy ya commit na karein. Rollback se pehle maintenance enable karein, pending Devnet receipts reconcile karein aur current database ka fresh backup lein. Compatible previous build ko same configuration aur database par restore karein. Old single-network release mein Mainnet rows isolate nahi hongi. Aise downgrade ke liye writes rok kar staging restore aur reconciliation pehle karein. Old backup ko current DB par blindly replace karne se later results aur payments lose ho sakte hain.

### MySQL staging check

Sirf **empty isolated staging database** par run karein. Local `.env.mysql-test` mein `MEGARACE_MYSQL_TEST_HOST`, `MEGARACE_MYSQL_TEST_PORT`, `MEGARACE_MYSQL_TEST_DB`, `MEGARACE_MYSQL_TEST_USER` aur `MEGARACE_MYSQL_TEST_PASSWORD` set karein. Database name `megarace_test` par end hona chahiye. Credentials sirf us database ke liye rakhein. `npm run mysql:check` migration retry, locking, network history aur Devnet tier queries check karta hai. Test rows review ke liye retained hain. Nonempty schema aur production mode par command refuse karta hai. Is check ka live pass pending hai.

## Hostinger deployment guide

1. Deployment ke liye separate approval lein. Pehle staging par `npm ci --include=dev`, `npm test`, `npm run security:check`, `npm run build` aur `npm audit` run karein. Database backup aur restore drill complete karein. Node.js **24.x** select karein.
2. Hostinger mein Node.js web app banayein. Project root mein `package.json`, `package-lock.json`, `build.mjs`, `app/`, `server/` aur `public/` rakhein. Git ya ZIP se source deploy kar sakte hain. `node_modules`, `.env*`, `.local`, test backups aur personal files upload na karein.
3. hPanel mein dedicated MySQL database aur restricted user create karein. Database ko create table, index aur app read/write permissions chahiye. Hostinger ke prefixed names aur actual host/port use karein. Usually `127.0.0.1` aur `3306` hote hain. Is project ke liye separate `DB_*` settings set karein. Automatic `DATABASE_URL` alone use nahi hota. Local SQLite history hosting par automatically transfer nahi hoti. Existing history migrate karni ho to separate verified import karein.
4. Production environment mein `NODE_ENV=production`, exact `MEGARACE_ORIGIN`, `MEGARACE_DEFAULT_NETWORK=free`, `MEGARACE_MAINNET_ENABLED=true`, `MEGARACE_MAINNET_READ_ONLY=true`, dedicated `MEGARACE_MAINNET_RPC_URL`, `MEGARACE_DEVNET_ENABLED=false` aur `MEGARACE_TRACE=false` set karein. Mainnet-only instance mein sponsor secret mat rakhein. Runtime secrets hPanel mein rakhein.
5. Build command `npm run build` hai. `esbuild` regular dependency hai, isliye `npm ci --omit=dev` ke baad bhi build kar sakte hain. Entry file `server/start.mjs` rakhein. Import ya `npm start` par server schema initialize karke assigned `PORT` par listen karta hai. Tests aur custom launchers ke liye `appFor` ko `server/app.mjs` se import karein. Environment change par restart aur code change par redeploy karein.
6. Domain/DNS link karein, SSL certificate activate karein, HTTP se HTTPS redirect aur exact origin check karein. Header, cookie aur forwarding behavior confirm karein. Deployment directories replace ho sakti hain. Persistent data MySQL mein rakhein. Scheduled backups aur independent encrypted exports ka restore test karein.
7. `GET /api/health` ka status `ok`, `GET /api/network` mein `mainnetReadOnly=true` aur `GET /api/health/rpc` mein Mainnet `verified=true` check karein. RPC endpoint HTTP 200 ke saath degraded status bhi report kar sakta hai. JSON body monitor karein. Runtime/build logs mein 429, API duration, database delays, connection failures aur RPC failures check karein. Health probes ko 30–60 second interval par rakhein.
8. Business / Cloud Node.js hosting par inbound WebSockets aur always-on workers supported nahi hain. HTTP polling isliye preserve ki gayi hai. Shared memory/process limits aur 120 s request timeout ko load test karein. Continuous Devnet settlement ke liye supervised persistent Node process ya VPS use karein. Worker restart par saved state se resume karta hai. Ek environment mein ek active reconciler rakhein.
9. Release se pehle real Phantom login, correct Explorer links, two-browser free race, maintenance, logout, failed RPC aur MySQL restore verify karein. Incident par maintenance enable karein aur upar diye rollback steps follow karein. Public release aur real-money features dono abhi unauthorized hain.

### Primary references

[Solana Kit](https://solana.com/developers/docs/frontend) · [Balance](https://solana.com/docs/rpc/http/getbalance) · [Signature history](https://solana.com/docs/rpc/http/getsignaturesforaddress) · [Helius RPC](https://www.helius.dev/docs/rpc/overview) · [Phantom messages](https://docs.phantom.com/solana/signing-a-message) · [SIWS](https://github.com/phantom/sign-in-with-solana)

[Hostinger deployment](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/) · [Node versions](https://www.hostinger.com/support/how-to-select-the-node-js-version-for-your-application/) · [MySQL](https://www.hostinger.com/support/connecting-a-hostinger-mysql-database-to-a-node-js-application/) · [Service limits](https://www.hostinger.com/support/hostinger-node-js-limits-for-web-and-cloud-plans/) · [Runtime logs](https://www.hostinger.com/support/how-to-use-node-js-runtime-logs-at-hostinger/)

## Race rules

The first complete, correct passage at 95% accuracy or higher wins. Every typed character counts towards accuracy, including corrected mistakes. Backspace does not count as another mistake. Official finish times use the server's receipt of a completed passage. Equal timestamps use accuracy, then a draw. Two finishes below 95% produce no winner. Leaving an active match cancels it. Unattended races time out after ten minutes.

Guests can start free races and practice without a wallet. Paste and drop are disabled in the typing input. Standard races are free. Optional devnet races use separate test transactions after wallet sign-in.

## Solana Devnet test races

Use two Phantom wallets in Testnet Mode on Solana Devnet. The sample economy uses free devnet SOL. The friend-room host sets a custom deposit (minimum 0.001 devnet SOL). Random matchmaking pairs players within their selected tier: 0.1, 0.2, 0.3, 0.5, 1.0, 5, 10, 50 or 100 devnet SOL. The winner receives 1.6 times one deposit, rounded down to whole lamports, and the site receives the remainder of the two-player pool. Players cover their test deposit network fees. A separate server fee payer covers settlement network fees, including refunds.

1. Run `npm run devnet:setup` on a trusted computer. It writes a dedicated server seed into .env.devnet with owner-only permissions and prints the public fee sponsor address. Keep an offline backup of the seed. Using a different seed changes every room vault and the fee payer. Never use an existing wallet seed phrase.
2. Fund the printed sponsor and both players with free test SOL at https://faucet.solana.com. A sponsor balance of 0.01 devnet SOL is sufficient for initial testing. Each player needs their selected deposit plus the wallet network fee.
3. Use a supervised, persistent test server for Devnet reconciliation. Keep its existing Devnet sponsor secret and database together. Keep secrets outside the deployment archive. Use HTTPS and verify the RPC health before testing.
4. Sign in with Phantom in each browser. Select **Solana Devnet** and choose **Random race** or **Friend duel**. Join with the second wallet. Once paired, each player approves the displayed deposit. Only server-prepared, signed transactions submitted through the app are tracked. Do not manually transfer tokens to a room address.
5. After both transfers finalize, race normally. Race history shows deposit and settlement receipts on the Solana Explorer devnet network. Refresh receipts while waiting for finalization.
6. Try a second race with only one deposit, then cancel. Check the full selected deposit refund on the explorer. Funding expires after five minutes. Ties, no qualifying finisher, and cancellations refund finalized app deposits. The server reconciles pending broadcasts before issuing refunds.

This implementation uses a server-controlled, per-room test vault and native System Program transfers. The operator holds the signing secret. It does not deploy an escrow smart contract. The payout worker runs in the Node.js process. If the host suspends the app, processing resumes on restart using the database. Keep the sponsor funded and monitor the process for RPC or configuration errors. The single-file HTML preview supports solo practice only.

If the terminal reports a devnet RPC outage, retain the database, server seed and existing signatures. The worker checks for confirmation again after a cooldown. After the funding window closes it checks outstanding deposits without broadcasting them again. For a dedicated Solana Devnet endpoint, set MEGARACE_DEVNET_RPC_URL in the server environment and restart; the server checks its genesis hash. Keep a provider URL containing an API key private.

When a dedicated provider is configured, temporary failures can fall back to the public Solana Devnet RPC. Set MEGARACE_DEVNET_RPC_FALLBACK_URL for a dedicated backup. Each endpoint must pass the Devnet genesis check. The server applies per-method backoff after transient failures.

Run `npm run devnet:check` to inspect the newest local SQLite room with drafts and the last signed room. It verifies saved driver signatures locally and checks Devnet receipts. For missing transactions it simulates unsigned drafts with their original blockhash or nonce. An old draft may have expired or already used its nonce.

Run `npm run devnet:timing` to prepare an unsigned draft for the latest local host, measure preparation and repeat simulation after 45 seconds. Both commands are read-only.

For one test session use `MEGARACE_TRACE=1 npm start`. The terminal shows RPC durations, transaction structure before and after wallet signing, verification and receipt timings. The browser console shows click-to-wallet-request and click-to-response time. The wallet controls its own popup, so the interval includes both wallet processing and user review.

## Delayed Phantom approvals

Run `npm run devnet:enable-wallets` once for the two most recently registered wallet addresses, or supply explicit public addresses with `npm run devnet:enable-wallets -- ADDRESS`. Review each devnet nonce account, rent and fee shown before answering y. The existing sponsor funds and controls the reusable accounts. This setup uses devnet System Program durable nonces; if the cluster rejects setup simulation, the command stops before broadcasting. No deposit is part of this setup.

Enabled wallets use the driver's durable nonce for new deposit drafts. Other wallets use a recent blockhash. The server simulates the payment, checks the exact signed transfer and co-signs it only during the five-minute room funding window. After cancellation, the worker invalidates a pending durable payment and reconciles the winning on-chain transaction before refunding. Legacy pending transactions continue using their original expiry rules. New standard deposits also require the room vault’s signature. Both formats charge the driver a two-signature network fee. An unsigned draft can be prepared as soon as the room opens. Only clicking Sign requests Phantom approval. If the wallet prepends fee instructions before the nonce, the app rejects the invalid message and offers a new standard deposit on the next click. A signed submission retry reuses the same bytes. When a previous confirmation conflicts with missing chain history the worker keeps checking that signature.
