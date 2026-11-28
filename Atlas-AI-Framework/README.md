# Atlas AI — Tool Orchestration Framework

Atlas is a local-first agent orchestration engine built with **JavaScript, Ollama and n8n**. This is a rebuilt, expanded implementation of the original n8n tool-router prototype. It provides a bounded execution loop, registered tools with argument validation, structured model decisions, execution traces, and an HTTP API.

## Architecture

```mermaid
flowchart LR
  A[HTTP client or n8n webhook] --> B[Atlas API]
  B --> C[Agent execution loop]
  C --> D[Ollama or deterministic demo]
  D --> C
  C --> E[Validated tool registry]
  E --> F[Tool result]
  F --> C
  C --> G[Final answer and trace]
```

## Quick start

Requires Node.js 20 or later. There are no npm dependencies.

```bash
npm test
npm run demo -- "Qualify lead L-101"
npm run demo -- "Calculate 25 * 12"
npm start
```

The default provider is a clearly labelled, deterministic **demo** that works offline without a model. It exercises the real orchestration runtime and tools. It is not an AI model.

For actual LLM-based orchestration, install Ollama, run `ollama pull llama3`, and ensure its local API is running.

PowerShell:

```powershell
$env:ATLAS_PROVIDER="ollama"
$env:OLLAMA_MODEL="llama3"
npm start
```

## HTTP API

- GET /health — engine availability and provider
- GET /tools — available tool schemas
- POST /run — submit a natural-language goal

From a second PowerShell window:

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:8787/run -ContentType "application/json" -Body '{"goal":"Qualify lead L-101"}'
```

The result includes status, provider, final answer, ordered tool calls, inputs and outputs, validation failures, and timings.

## Built-in tools

| Tool | Purpose |
|---|---|
| calculate | Structured arithmetic without arbitrary code evaluation |
| lookup_lead | Retrieve a synthetic example lead |
| qualify_lead | Deterministic business-rule scoring |
| knowledge_search | Search local documentation snippets |
| web_research | Retrieve search results from the fixed Wikipedia API |

The lead records and thresholds are demonstration data. The web research tool requires internet access and sends its query to Wikipedia; do not submit confidential information.

## n8n integration (Windows Docker Desktop)

1. Stop the Atlas server if already running.
2. In PowerShell, set a locally chosen API token of at least 16 characters, then start Atlas:

```powershell
$env:ATLAS_HOST="0.0.0.0"
$env:ATLAS_API_TOKEN="REPLACE_WITH_YOUR_OWN_LONG_RANDOM_TOKEN"
npm start
```

3. Import `n8n/atlas_workflow.json` into your existing n8n instance.
4. In the Call Atlas API node, create a Header Auth credential with name `Authorization` and value `Bearer YOUR_ACTUAL_TOKEN`. Do not commit the credential or token.
5. The URL uses `host.docker.internal` for Docker Desktop. If n8n runs directly on the host, change it to `http://127.0.0.1:8787/run`.
6. Start the n8n test webhook and submit a JSON POST body such as `{"goal":"Qualify lead L-101"}`. Use the test URL displayed by n8n.
7. Configure inbound webhook authentication before enabling it or exposing it outside your machine. The workflow is inactive by default.

## Design and reliability

- Registered function names only; no arbitrary model-generated code execution.
- Strict scalar argument schema validation, including type, allowed values and bounds.
- Bounded model decisions, duplicate-call detection, cancellation-aware tool timeouts.
- Optional fallback Ollama model via OLLAMA_FALLBACK_MODEL.
- Local-only API binding by default; bearer token required for non-loopback binding.
- JSON request limits, concurrency limits, structured errors, and execution traces.

## Project layout

```text
src/
  agent.mjs       Bounded execution loop
  registry.mjs    Tool registration and validation
  tools.mjs       Built-in tool implementations
  models.mjs      Ollama and deterministic demo providers
  server.mjs      HTTP API
  cli.mjs         Command-line demo
test/             Automated tests
n8n/              Importable workflow integration
.github/workflows/ Continuous integration
```

## Verification and scope

The automated tests cover multi-step execution, numeric operations, knowledge retrieval, invalid tool arguments, decision recovery, duplicate protection, the web-search interface, mocked Ollama response and fallback, and the authenticated HTTP API. No live Ollama model, n8n runtime, or external Wikipedia request was exercised in the build environment. Run those integrations locally before demonstrating them.

This is a development framework, not a hardened multi-tenant production service. Long-running custom tools must cooperate with cancellation; do not expose the server directly to the public internet without TLS, additional access controls, logging policies, and rate limiting.

Official integration references: [Ollama chat API](https://docs.ollama.com/api/chat), [n8n HTTP Request node](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.httprequest/).


## Original Design & Development Documentation

Atlas originated as an AI orchestration engine built using n8n, JavaScript and Ollama.

The original project documentation covers:

- System architecture and orchestration design
- LLM-powered decision-making
- Dynamic tool selection and execution
- Workflow implementation
- Testing and development
- Proposed future capabilities

[View the original project documentation (PDF)](atlas-original-design.pdf)

These notes document the original prototype and proposed roadmap, prior to the rebuilt framework available in this repository.
