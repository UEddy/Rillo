# Agents: research

Read on 2026-11-29 from each vendor's own pages. Quotes are as the pages state them. None
of these are ME URLs, so under this project's rule (only ME's own sources count as confirmed) they are **third-party and unverified
as ME facts**; each loaded from the vendor's own domain (HTTP 200) and is cited for that
vendor's own terms only. Where a page didn't say something, this file says so rather than
guessing.

## 1. A model at zero cost

The model has one job: turn the underwriter's decision into one sentence. The hard rules
decide (`underwriter/rules.mjs`). Each pass needs at most 2 calls per changed cap, so a
few calls a day; any free tier is enough. Without a model the agent uses its template, so
nothing depends on a model being available.

### Google AI Studio (Gemini API)

- **Pages.** Every `ai.google.dev/gemini-api/docs/...` page now redirects (301) to
  `aistudio.google.com/docs/...`. Read there: `/pricing`, `/rate-limits`, `/terms`
  (effective March 23, 2026), `/billing` and `/openai`.
- **Free tier: yes.** The pricing page's free column reads "Free of charge" for Gemini 3.8
  Flash, Gemini 3.6 Flash, Gemini 3.5 Flash-Lite and Gemini 4 Hydrogen. Gemini 4 Carbon,
  Argon and Neon are "not available on the Free tier".
- **Rate limits: not published per model.** The rate-limits page says: "Rate limits depend
  on a variety of factors (such as your usage tier) and can be viewed in Google AI
  Studio." It also says limits apply "per project, not per API key" and that RPD resets at
  midnight Pacific.
- **Card: not required, as far as the pages say.**
  - The billing page says: "New accounts begin on the Free Tier."
  - Moving to paid means "linking a billing account and prepaying to add a minimum of $5."
  - Nothing says the free tier needs a card. The billing page also says some projects
    "need verification" for the free tier.
- **Data use on the free tier.** Terms, "Unpaid Services":
  - Google "uses the content you submit to the Services and any generated responses to
    provide, improve, and develop Google products and services".
  - "human reviewers may read, annotate, and process your API input and output."
  - "Do not submit sensitive, confidential, or personal information to the Unpaid
    Services."
- **Regions.** The terms say: "You may use only Paid Services when making API Clients
  available to users in the European Economic Area, Switzerland, or the United Kingdom."
- **OpenAI-compatible endpoint.** `https://generativelanguage.googleapis.com/v1beta/openai/`,
  with `Authorization: Bearer <key>`.

### Groq

- **Pages:** `console.groq.com/docs/rate-limits`, `/docs/openai`, `/docs/models`,
  `/docs/your-data`, and `groq.com/pricing`, `/privacy-policy` and `/terms-of-use`.
- **Free plan: exists; its numbers are unconfirmed.**
  - The rate-limits page has "Free Plan Limits" and "Developer Plan Limits" sections, but
    the table shown is "the base limits for the Developer plan".
  - That table lists `openai/gpt-oss-20b` at 30 RPM, 1K RPD, 8K TPM and 200K TPD. The
    models page shows different figures for the same model, unresolved.
- **Card: no page says either way.**
- **Data.**
  - "By default, Groq does not retain customer data for inference requests."
  - Inputs and outputs are logged only for reliability or abuse investigations, "retained
    for up to 30 days".
  - "All customers may enable Zero Data Retention (ZDR) in Data Controls settings."
  - No page found says whether Groq trains on API data.
- **OpenAI-compatible endpoint.** `https://api.groq.com/openai/v1`, with
  `Authorization: Bearer <key>`.

### OpenRouter (free models)

- **Pages:** `openrouter.ai/docs/api-reference/limits`, `/docs/faq`, `/pricing`,
  `/docs/features/privacy-and-logging` and `/terms`.
- **Limits.** Free (`:free`) models allow 20 requests a minute and 50 a day, rising to
  1,000 a day after at least 10 credits have been bought: "The `limit` tier is selected by
  all-time credits purchased."
- **Card: the pages contradict each other.**
  - The pricing page's Free plan shows "Payment options: No".
  - Terms §4.1 says: "Currently, OpenRouter requires users to purchase Credits to make API
    calls and access the Service, with a minimum ... of $5".
  - Until that is settled, it may be card-gated, and **a card-gated tier doesn't count as
    free here** (Eddy's cards are declined).
- **Data.**
  - OpenRouter: "Prompt and completion are not logged by default."
  - Free-model providers may log or train. A separate privacy setting for free models
    controls routing to them.
- **Endpoint.** OpenAI-compatible, at `https://openrouter.ai/api/v1` (inferred from the
  documented `/api/v1/...` routes), with `Authorization: Bearer <key>`.

### Recommendation (Eddy decides)

- **Primary: Gemini's free tier.**
  - It is the only one whose pages state outright that new accounts start free, with paid
    use needing a billing account linked on purpose.
  - Its data terms are the weakest: free-tier input may be read by people and used for
    training. That is acceptable here only because of what the underwriter sends: the
    decision's figures (limits, counts, percentages), no ME ID, no address, nothing
    personal (`underwriter/reason.mjs` `factsFor`; the test "the model never sees the ME ID
    or an address").
  - Check the region rule above against where Eddy operates.
- **Fallback: Groq.** It has better data terms (no retention by default, Zero Data
  Retention available), but its free-plan numbers and any card requirement must be
  checked at signup.
- **Not OpenRouter**, unless its terms are clarified: they say API calls require buying
  credits.
- **Always: the template.** If no key is set, or a model fails the validator twice, the
  agent writes its template reason. So a model outage never stops a cap change.

The setup is the same for all three (OpenAI-compatible): set `RILLO_MODEL_PROVIDER`
(`gemini`, `groq` or `openrouter`), `RILLO_MODEL` and the `RILLO_MODEL_API_KEY` secret.
Model ids are left to the operator, because free lists change. Take Gemini's from AI
Studio's model list; Groq's table names `openai/gpt-oss-20b`.

## 2. Running the always-on parts for free: GitHub Actions

Pages read on docs.github.com:
- the `schedule` event (in "events that trigger workflows"),
- "About billing for GitHub Actions",
- "Using secrets in GitHub Actions",
- "Control the concurrency of workflows and jobs".

The schedule page was long, so its facts come from the fetch tool's summary rather than
verbatim text; they match GitHub's long-standing documented behaviour.

- **Shortest interval:** "once every 5 minutes". Scheduled runs "can be delayed during
  periods of high loads", and some queued jobs "may be dropped".
- **Inactivity.** In a public repository, schedules are disabled "when no repository
  activity has occurred in 60 days". Scheduled workflows run on the default branch only.
- **Cost on public repositories:** "The use of standard GitHub-hosted runners is free: In
  public repositories".
- **Cost on private repositories (Free plan).**
  - The included compute is "$12 USD" a month, "expressed as a monetary amount, not a fixed
    number of minutes".
  - Linux 2-core is "$0.006" a minute, so the $12 covers about 2,000 Linux minutes.
  - The page doesn't say how a run is rounded (unverified).
  - The same allowance also pays for this repo's other workflows (`app.yml`,
    `contract.yml`).
  - What happens past the allowance without a working card isn't stated on the pages
    read (unverified).
- **Secrets.**
  - Created under Settings > Secrets and variables > Actions, used as
    `${{ secrets.NAME }}`.
  - Not passed to workflows triggered from forks.
  - Secrets are masked in logs. Other values need `::add-mask::`.
- **Concurrency.** With a `concurrency` group, at most one run is in progress; a newly
  queued run waits as `pending` and replaces any older pending one.

**What that means for Rillo.**
- **The recorded demo doesn't need hosting.** Its auto-repay window is 120 s and its grace
  period 300 s, shorter than GitHub's 5-minute minimum and its possible delays. So
  `demo/run.mjs` runs the keeper and underwriter itself, at the right moments, during the
  recorded run.
- **The real product (14-day term, 7 days' grace) fits a schedule easily.**
  `.github/workflows/agents.yml` asks for one keeper pass and one underwriter pass every 15 minutes (hourly until 2026-12-12),
  with a concurrency group. GitHub starts scheduled runs when it can: it started this one 19
  times from Dec 2 to Dec 11, not about 200. It runs only while the repository variable
  `RILLO_AGENTS_ENABLED=true` (on since 2026-12-11), and is free on a public repository. On a private
  repository these runs draw on the plan's included minutes, so it would have to be slowed or turned off there.

## 3. MCP: the spec, the SDK and the Claude clients

- **Spec.** modelcontextprotocol.io/specification is built from `schema/2026-07-28`, and
  `/specification/latest` serves 2026-07-28.
- **Stdio rules (2026-07-28, transports/stdio).**
  - "The server MUST NOT write anything to its stdout that is not a valid MCP message."
  - It "MAY write UTF-8 strings to its stderr for any logging purposes".
  - Messages are newline-delimited.
  - `mcp/server.mjs` logs to stderr only, and `test/protocol.test.mjs` parses every stdout
    line as JSON-RPC.
- **TypeScript SDK.** The official repository (github.com/modelcontextprotocol/typescript-sdk)
  now ships v2 as "the stable release line", as `@modelcontextprotocol/server` and
  `@modelcontextprotocol/client`. The v1 package `@modelcontextprotocol/sdk` lives on the
  `v1.x` branch. npm registry, 2026-11-29:
  - **`@modelcontextprotocol/server` 2.4.0**, published 2026-10-23, depends on `zod`
    `^4.2.0`. Used here, pinned exactly, with `zod` 4.6.7 (published 2026-10-12).
  - `@modelcontextprotocol/sdk` 1.32.2, published 2026-10-23. Its `LATEST_PROTOCOL_VERSION`
    is `2025-11-25`. Not used.
- **Measured with 2.4.0.** Over the `initialize` handshake, the server negotiates up to
  `2025-11-25`:
  - a client asking for `2026-07-28` is answered with `2025-11-25`;
  - `2025-11-25` and `2025-06-18` are answered as asked.

  The client then decides whether to proceed, per MCP version negotiation.
- **API used.**
  - `new McpServer({ name, version })`;
  - `registerTool(name, { title, description, inputSchema: z.object(...), annotations },
    handler)`;
  - `StdioServerTransport` from `@modelcontextprotocol/server/stdio`.

  These are the package's own README and typings.
- **Claude Code** (code.claude.com/docs/en/mcp).
  - `claude mcp add [options] <name> -- <command> [args...]`, with `--env KEY=value`,
    `--transport stdio`, and `--scope local|project|user`.
  - The project scope is stored in `.mcp.json` as `{"mcpServers": {"<name>": {"command",
    "args", "env"}}}`.
  - "`${VAR}` expansion applies to stdio `command`, `args`, and `env`". This is how the
    agent's key stays out of the file (README.md).
- **Claude Desktop** (modelcontextprotocol.io/docs/develop/connect-local-servers).
  - The config file is `claude_desktop_config.json`:
    - macOS: `~/Library/Application Support/Claude/`
    - Windows: `%APPDATA%\Claude\`
    - Linux: `~/.config/Claude/`
  - Format: `{"mcpServers": {"<name>": {"command", "args", "env"}}}`. Restart Desktop after
    editing.
  - That page documents no `${VAR}` expansion, so a key in `env` sits in the file as plain
    text (README.md says what that means).
