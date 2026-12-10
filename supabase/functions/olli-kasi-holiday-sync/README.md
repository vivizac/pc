# Stage 3 deployment prerequisites (do not apply yet)
- Stage 1 PR #674 and stage 2 PR #675 must be integrated first. This branch is stacked on #675.
- Keep the KASI_SPECIAL_DAY_SERVICE_KEY only in Edge Function secrets.
- Create a separate cryptographically random cron invocation token (at least 32 characters), set Edge Function secret OLLI_KASI_CRON_TOKEN and Vault secret olli_kasi_cron_token to the same value. Do not commit either value. No value has been provisioned.
- Deploy olli-kasi-holiday-sync with gateway JWT verification disabled ONLY for this function, because it authenticates the dedicated token itself. Do not disable verification for other functions. The manual preview function is unchanged. Deploy function and provision secrets before enabling the cron migration during the eventual authorized release.
- pg_cron dispatches every 5 minutes in one daily hour (02:00–02:55 Seoul), five rolling years per month, at most 60 monthly queries/day plus pagination. A positive validated response confirms only the returned dates; empty/error is a skip. No automatic deletion or editing of existing global or academy-specific rows.
- Estimates only cover fixed solar dates under the current law; uncalculated lunar/substitute/election/temporary dates are unknown. No estimate closes a class. Existing confirmed dates always win. Forecasts extend on successful positive sync, with the first horizon seeded by migration.
- Do not run live calls, apply migrations or deploy until explicitly authorized. Stage 4 alerting and stage 5 cross-feature regression are not included.
