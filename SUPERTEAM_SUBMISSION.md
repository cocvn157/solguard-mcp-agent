# Superteam Earn Submission Kit — `SolGuard MCP` (AI Agents Track)

- **Listing URL:** https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data
- **Deadline:** `2026-12-15 23:59:59 UTC` (`2026-12-16 06:59:59 UTC+7`)
- **Multi-Track Eligibility:** Distinct project & separate codebase from Consumer Apps entry (`MintCheck`), compliant with Long Tail rules allowing different projects per track.

---

## Quick 60-Second Prep Before Submitting on Superteam Earn

1. **Upload Demo Video (`<= 3 min` link required by Superteam Earn):**
   - Local HD file ready: `C:\Users\NITRO\.gemini\antigravity\scratch\solguard-mcp-agent\demo\solguard-mcp-demo.mp4` (`1280×720`, `44.0s`, `2.16 MB`).
   - Direct CDN backup link (`HTTP 200`): `https://cdn.jsdelivr.net/gh/cocvn157/solguard-mcp-agent@256aad3406490b44cbd7bbf09147b6dd7f72afdb/solguard-mcp-demo.mp4`
   - Upload `solguard-mcp-demo.mp4` to Loom (unlisted/public), YouTube Unlisted, or X, then paste that URL into Field #2 below.

---

## Copy-Paste Form Answers (All 7 Superteam Earn Fields)

### 1. Public GitHub repository
`https://github.com/cocvn157/solguard-mcp-agent`

*(Live Web Console URL: `https://cocvn157.github.io/solguard-mcp-agent/`)*

### 2. Demo video, up to 3 minutes (YouTube, Loom, or X)
`<PASTE YOUR LOOM / YOUTUBE UNLISTED / X VIDEO LINK UPLOADED FROM demo/solguard-mcp-demo.mp4>`

### 3. Project name and one-line pitch
`SolGuard MCP — Fail-closed Solana AI agent policy gate, 6-tool stdio MCP server, and SHA-256 hash-chained audit ledger combining CoinGecko market depth with live Solana RPC authority checks.`

### 4. What role does Coingecko API play in your project?
```text
CoinGecko supplies the real-time Solana market telemetry behind SolGuard's autonomous scanning, policy enforcement, and portfolio rebalancing:
1. GET /api/v2/networks/solana/trending_pools?page=1&include=base_token drives solguard_scan_longtail and our live agent cycle scanner, filtering long-tail pools by reserve USD, 24h volume, and volatility bounds.
2. GET /api/v2/networks/solana/tokens/{mint}?include=top_pools feeds our constant-product AMM slippage invariant in solguard_policy_gate, enforcing strict basis-point caps and computing quantitative maxSafeTradeUsd remediation limits when an AI agent proposes an oversized swap.
3. GET /api/v2/networks/solana/tokens/{mint}/info supplies GT Score, top-10 holder distribution, developer holdings, and honeypot telemetry while distinguishing established protocol/exchange vaults from thin meme concentration.
4. GET /api/v3/simple/token_price/solana powers solguard_rebalance_plan for live portfolio valuation and capped rebalance leg sizing across SOL, USDC, JUP, and BONK.
```

### 5. How does your project use Solana?
```text
SolGuard MCP uses live Solana Mainnet-Beta JSON-RPC (solana-rpc.publicnode.com) as a hard fail-closed guardrail inside both our Node stdio MCP server (src/mcp/server.ts), CLI cycle (npm run agent:cycle), and web observability console:
1. Every solguard_policy_gate evaluation executes getAccountInfo (jsonParsed) + getSlot directly against Solana mainnet to inspect Classic SPL, Wrapped SOL, and Token-2022 mints.
2. Detects active Mint Authority, Freeze Authority, and Token-2022 extensions (Permanent Delegate, Transfer Hook, Mint Close Authority, and Transfer Fee basis points) and deterministically blocks prompt-injected trades that violate active agent policies (proven live against PYUSD Permanent Delegate & Freeze authorities).
3. Stamps every ALLOW/DENY decision with the live Solana mainnet slot and commits decisions into a cryptographic SHA-256 hash-chained audit ledger (solguard_append_ledger_exec / solguard_verify_ledger).
Live Observability Console: https://cocvn157.github.io/solguard-mcp-agent/
```

### 6. Team members' X handles
`@cocvn157`

### 7. Any feedback on building with Coingecko API?
```text
Pairing GeckoTerminal's trending_pools and tokens/{mint}?include=top_pools endpoints with live Solana JSON-RPC made deterministic pre-execution agent guardrails straightforward across both Node MCP servers and browser UIs. Exposing consistent CORS headers on 429 rate-limit responses and supporting multi-mint batching on /tokens?include=top_pools would further simplify autonomous agent scanning loops.
```
