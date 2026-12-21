# Repository rules for AI coding agents

This repository runs a live news site (td-arabi.com) with an automated publishing pipeline.
A wrong commit here can take the site down or publish bad content. Read this file fully before any action.

## Absolute prohibitions
- NEVER push to `main`. Always work on a branch named `agent/<short-description>` and open a Pull Request.
- NEVER modify anything inside `.github/workflows/`.
- NEVER modify, move or delete published articles under `data/articles/` or generated pages under `news/`.
- NEVER touch secrets, tokens, `.env` files, or repository settings.
- NEVER enable or use any paid service, add a payment method, or incur any cost.
- NEVER change publishing logic, scheduling, filters, quality gates, or the worker code.
- NEVER run a force push, rebase published history, or delete branches you did not create.

## Required before any change
- Read `SITE_RULES.md` first. It defines content, image and quality rules.
- Make the smallest change that solves the stated problem. No unrelated refactors, no reformatting of files you were not asked to touch.
- Run the local build and confirm it passes before opening the PR.
- For any visual change, attach before/after screenshots to the PR.

## Pull request requirements
Every PR must state: the problem, the change made, how it was tested, and what could break.

## Content rules (summary — SITE_RULES.md is authoritative)
- Modern Standard Arabic only. No dialect.
- No religion, politics, gambling or adult content.
- No prices or specifications without an official source.
- Minimum 650 words per article.

## If anything is unclear
Stop and ask. Do not guess. Open the PR as a draft and describe what is blocking you.
