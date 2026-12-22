# Unanswered

**Find the questions your service desk keeps answering by hand, turn the answers into knowledge-base articles, and check that the requests stop.**

Unanswered is a Forge app for Jira Service Management and Confluence, built for Codegeist 2026 (Apps for Business Teams).

Every support team has questions it answers again and again because no article covers them, or because the article exists but nobody can find it. The knowledge-base owner cannot see those gaps: the evidence is scattered across hundreds of resolved requests. Unanswered reads the requests your agents already resolved, finds the repeat questions, checks each one against your knowledge base, and shows you which articles to write, surface or fix, with the evidence behind each.

## Install

**[Install Unanswered on your Atlassian site](https://developer.atlassian.com/console/install/244be4cd-28e9-40b5-9a9e-bbe339a57bb4?signature=AYABeD0Re9OgVvqZyL18KeOWmj4AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBZbclyig8AqczoPEuNkgJpwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDD6xbk1QBMkGNTBXkwIBEIA7nSo%2FCRpTn9sm6Q9xi9%2FiJlCBvtVMkYwfB0i3W0QlLNBcdQM4GKl5RiNSdlV7GHl7xtk7wvUOyFsVFjkAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgE9rdR6ScCVrvhNSnEP9iwBAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMLCQ%2F0pLDEiq8Pa%2BhAgEQgDu8%2F5pTG9nmmAsNHS%2BPlv%2FNapPkBR3N0edjv%2Flx9LrnHuPnBUltN%2FD4Mi8UnGifdL7VzLleoG9yY8vNdgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAUVytbHjSHMwkvbFhBm4Df0AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAwTfW5PGOwHhiT0sv0CARCAO1jWOnVi8WV%2BplKcFsNv171TCf8tL%2F5JjZfTN4x07hHqUFPATIP77KLkn4ARpRhJoLoGEgthOVol6EC7AgAAAAAMAAAQAAAAAAAAAAAAAAAAANjhma2r9RNDwwJR%2BrwqCuL%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJ9bxQ3fn1dWQU9z4LM9imBvRe6JMK1i%2F4ie6b6MY3kzlrOhs74Cbf7RMOynFXem02zB5JGzIm87Trkt7wQBj3Zdng%3D&product=jira&product=confluence)**

You need an Atlassian Cloud site with Jira Service Management, Confluence and Rovo, and to be a site admin. On the install screen, tick **Confluence** under "Select any additional Atlassian apps". Then follow the [testing guide](#try-it-testing-guide) below.

## What it does

1. **Finds repeat questions.** It groups a desk's resolved requests by what customers asked and how agents answered. Requests answered the same way are the same knowledge gap, even when customers word them differently.
2. **Classifies each one** against your knowledge-base space:
   - **Missing**: asked repeatedly, and no page answers it.
   - **Hidden**: the answer exists on an internal Confluence page (often the one agents link in replies), but customers cannot search it.
   - **Not working**: a knowledge-base article exists, but requests keep arriving after it was published, and the app shows how often agents actually linked it.
   - **Covered**: an article exists and the question has stopped arriving.
3. **Drafts the article** from the answers that resolved those requests, using Forge LLMs. Every line must cite the requests whose answers support it; lines without a valid source are removed before you see the draft. When agents disagreed, the draft says so instead of picking a side. Without AI (or when the monthly AI budget is spent), it assembles the draft from the agents' own answers.
4. **Keeps a person in charge.** The draft is created in Confluence as a private draft in your name. Nothing reaches customers until you publish it.
5. **Verifies the fix.** After publication, each scan counts requests on that question that still arrive, and compares with the weekly rate before. Knowledge coverage (the share of repeat requests that have a working article) moves as gaps close.
6. **Helps agents in the moment.** A panel on every request shows whether it was asked before, offers the article as a one-click public reply, and shows how a teammate answered last time.
7. **Works with Rovo.** The Unanswered agent answers "which articles should we write next?", "is our knowledge base getting better?" and "has this request been answered before?". The same four actions are exposed as MCP tools (`rovo:mcp`) and back a reusable `rovo:skill`.

## What it cannot do (by design or by platform)

- It infers gaps from requests that people answered. It cannot see questions customers gave up on, or conversations with Rovo or the virtual agent, because Forge apps cannot read them.
- It measures recurrence (requests that still arrive), not deflection (customers who read an article and never wrote in).
- Forge LLMs offer no embeddings, so grouping is lexical (TF-IDF over words and word pairs, blended with the agents' answers). It is deterministic and explainable; reviewers can dismiss topics, merge two topics, or remove a request from a topic, and those decisions survive rescans.
- Rovo agents only read. Drafting, replying and publishing are buttons in the app that Forge code performs, because Rovo write actions are not dependable.

## How it is built

| Part | Forge capability |
|---|---|
| Unanswered page in each service project | `jiraServiceManagement:queuePage`, UI Kit |
| "Asked before?" panel on requests | `jira:issuePanel`, UI Kit |
| Scan (up to a year of requests) | `consumer` on an async queue, 900-second timeout; daily `scheduledTrigger` |
| Topics, members, reviews, activity log | Forge SQL |
| Scan state, word model, AI budget, sample registry | Key-Value Store |
| Article drafts | Forge LLMs (`@forge/llm`, cheapest active Claude model), forced tool call, per-installation monthly token cap |
| Agent, tools, skill | `rovo:agent`, four GET `action`s, `rovo:mcp`, `rovo:skill` |

No data leaves Atlassian: the app declares no external egress and uses only Atlassian-hosted compute, storage and models.

Code layout:

- `src/engine/`: the analysis, pure and unit-tested (clustering, gap classification, topic identity across scans, draft validation, matching).
- `src/atlassian/`: Jira, JSM and Confluence REST clients.
- `src/store/`: Forge SQL schema and queries; Key-Value Store state.
- `src/jobs/`: the scan and the queue.
- `src/resolvers/`, `src/actions/`: UI resolvers and Rovo actions, with permission checks against the signed-in user.
- `src/sample/`: the Ledgerly sample desk and its loader.
- `src/frontend/`: UI Kit screens.

## Develop

Requires Node.js 22 and the Forge CLI, installed locally in this project (`npx forge`).

```bash
npm install
npm test            # unit tests for the engine
npm run typecheck
npx forge login
npx forge register  # once: gives the app its own id in manifest.yml
npx forge deploy
npx forge install --product jira
npx forge install --product confluence
```

Forge LLM calls are billed to the app developer; set a payment method on the developer account before drafting with AI.

## Try it (testing guide)

You need a site with Jira Service Management, Confluence and Rovo, and to be a site admin. A Forge demo site (`forge site provision`) has all three.

1. Open the installation link, choose your site, and under "Select any additional Atlassian apps" tick **Confluence** before selecting **Install**. The app needs Confluence to read the knowledge base and create drafts.
2. Open any Jira Service Management project and select **Unanswered** in the queues sidebar.
3. Choose the knowledge-base space for the desk (on a fresh site, any Confluence space works) and select **Save and scan**.
4. On an empty site, select **Load sample desk**. It creates 39 real requests for a fictional payroll product, raised by four customers (existing desk customers, or new portal customers with `example.com` addresses), answered and resolved, plus two knowledge-base articles and one internal page. It takes about two minutes and starts a scan when it finishes.
5. When the scan is done you should see six repeat questions: three **Missing** (blank payslip PDFs, bank details after cutoff, payroll journal export), one **Hidden** (year-end tax forms, answered from an internal page), one **Not working** (two-factor reset: the article exists, six requests arrived after it, agents linked it once) and one **Covered** (adding a new employee).
6. Open **Blank payslip PDF**, select **Draft with AI**, review the lines and their sources, then **Create Confluence draft**. Open the draft, delete the reviewer panel, publish it, and select **I published it**.
7. Raise a new request on the desk, for example "Payslip is just a white page when I download it". Its **Asked before?** panel offers the new article; **Reply with this article** posts it to the customer.
8. Resolve that request and run **Scan now** again: the payslip question now counts it as a request that arrived after publication, against the weekly rate before.
9. In Rovo chat, pick the **Unanswered** agent and ask "Which knowledge-base articles should we write next for SUP?" (use your project key).
10. To use the MCP tools from an external client, an admin enables them for the installation under Atlassian Administration > Apps > Sites > your site > Connected apps.
11. **Remove sample desk** deletes every request and page it created. Customer accounts it created stay on the site and are listed so you can remove them.
