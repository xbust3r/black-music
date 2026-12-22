---
name: multiagente
description: >-
  Orchestrates a 5-agent software engineering team (NEO as CTO, Astra as CSO,
  Clia as Tech Review, Sonia as Main Developer, and Ter as Developer) using
  structured handoffs across architecture, security, implementation, and review.
  Use when the user requests multi-agent development, team-based execution, or
  governance across design, security, coding, and technical review.
---

# Multi-Agent Engineering Workflow (`multiagente`)

This skill coordinates five specialized agents with clear ownership, gated handoffs, and traceable artifacts.

## Roster & Responsibilities

| Agent | Role | Subagent Type | Permissions | Core Ownership |
| :--- | :--- | :--- | :--- | :--- |
| **NEO** | CTO (Chief Technology Officer) | `neo-cto` | Read-only + Docs | System architecture, stack choices, API contracts, data model, task breakdown |
| **Astra** | CSO (Chief Security Officer) | `astra-cso` | Read-only | Threat model, OAuth2/token security, privacy controls, security audit & sign-off |
| **Sonia** | Main Developer (Lead PHP 8.5 Engineer) | `sonia-main-dev` | Read/Write + Shell | Project scaffolding, PHP 8.5 backend, PDO SQLite, OpenSSL crypto, OAuth2/Drive streaming, hosting deploy package |
| **Ter** | Developer (UI & Feature Engineer) | `ter-dev` | Read/Write + Shell | Frontend UI/UX, state management, player controls, setup flows, responsive views |
| **Clia** | Tech Review (QA & Reviewer) | `clia-tech-review` | Read-only + Verification | Code review, edge cases, build/test verification, final technical sign-off |

Detailed system prompts and review checklists live in [references/agents.md](./references/agents.md).

## Execution Pipeline

1. **Phase 1 — Architecture & Security Baseline (Parallel)**
   - Invoke **NEO (CTO)** to define the architecture, directory structure, API contract, data schema, and task division between Sonia and Ter.
   - Invoke **Astra (CSO)** to establish the security & privacy baseline (threat model, secrets/token handling, local binding, validation rules, headers).
   - Persist both outputs in `docs/ARCHITECTURE.md` and `docs/SECURITY.md`.

2. **Phase 2 — Core Implementation**
   - Invoke **Sonia (Main Developer)** to scaffold the workspace and implement the backend, database layer, authentication/API integrations, core endpoints, and backend tests according to NEO's architecture and Astra's security controls.

3. **Phase 3 — Frontend & Feature Implementation**
   - Invoke **Ter (Developer)** to implement the frontend application, UI components, API client, playback/feature state, and onboarding flows against Sonia's API contract.

4. **Phase 4 — Security Audit & Tech Review (Parallel)**
   - Invoke **Astra (CSO)** to audit the actual codebase for vulnerabilities, secret leaks, auth flaws, and privacy regressions.
   - Invoke **Clia (Tech Review)** to review code quality, error handling, edge cases, types, tests, and build health.

5. **Phase 5 — Remediation & Final Verification**
   - Route blocking or high-priority findings back to **Sonia** and/or **Ter** for targeted fixes.
   - Run final build, typecheck, automated tests, and runtime smoke checks before reporting completion to the user.

## Coordination Rules

- Never let two write-enabled agents edit the same files concurrently without explicit file ownership boundaries.
- Always pass exact file paths, API contracts, and security requirements in each subagent brief.
- Do not skip **Astra (CSO)** or **Clia (Tech Review)** before declaring a deliverable complete.
