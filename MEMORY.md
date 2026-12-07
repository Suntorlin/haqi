# MEMORY

## Claude runtime auth

- Claude sessions run on the HAQI Claude account pool (subscription OAuth accounts), not AWS Bedrock.
- Pool config: `$HAPI_HOME/claude-accounts.json`; per-account `CLAUDE_CONFIG_DIR` holds credentials and native transcripts.
- Runner enables it per session via `HAPI_CLAUDE_ACCOUNT_HANDOFF=1` (+ `HAPI_CLAUDE_ACCOUNT`, `HAPI_CLAUDE_ACCOUNT_AUTO`); see `cli/src/claude/accounts/`.

## Runtime gotcha

- Runner spawns `bun cli/src/index.ts`, so a running session keeps the code it started with. After a CLI fix, restart affected sessions before verifying.
