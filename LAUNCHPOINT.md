# Launchpoint MCP deployment

## Direct Railway OAuth with the existing Mini installation

Keep the existing `LAUNCHPOINT_MCP_MODE=mini`, runner credential and one
Railway replica. Confirm `DATA_DIR` is on the private persistent volume.
The Mini continues serving requests until pairing succeeds. No Launchpoint
key, callback URL, client ID or secret needs to be configured.

After deployment run `node runner/connect-launchpoint.js` from the updated
checkout on the signed-in Mini. The launcher uses its existing runner
credential to start pairing. Choose read-only access for the internal
dashboard and the campaign workspaces in Launchpoint within ten minutes.
The localhost callback hands the authorization code to Railway over HTTPS.
Only Railway exchanges it using PKCE. Pairing checks all seven read tools for each mapped campaign, including
Discord access, before replacing the active connection.

Railway then reads directly from `/api/internal/mcp` and stores its rotating
grant in `DATA_DIR/launchpoint-oauth.bin`, encrypted using a key derived
from the runner credential. Keep the volume and credential private.
Rotating that credential requires pairing again. A failed refresh does
not send new jobs to Claude. Re-run pairing to restore access if necessary.
Keep the setup script off public web routes. The existing portal displays
synced content to anyone who can access it.

Verify `mcpOAuth` is `connected`, `mcpMini` is null, and `mcpWrites` is false
in the portal state. Check all seven message timestamps advance on two
five-minute passes. Verify analytics and application data after 15 minutes
and Relay formats after an hour. Previously claimed jobs can finish during
the transition. The separate reader can stay idle. Existing Chrome audits,
sends and other Mini jobs continue. For rollback, with the Mini reader
running, stop the portal, move the encrypted grant out of the data
directory into private storage, then restart the portal in Mini mode.

## Mac Mini reader before pairing

Use a single Railway web process. Set `LAUNCHPOINT_MCP_MODE=mini` on the
portal and keep its existing runner authentication and portal password.
No Launchpoint URL, bearer credential or REST key is needed on Railway.
The Mini pulls read requests over HTTPS. The queue and recent message
snapshot are in memory. Restarting the portal drops outstanding reads and
the next sync rebuilds them. Never use multiple replicas with this queue.

After the release is approved and the Mini has the updated runner checkout,
run `zsh runner/install-mcp.sh` there, as the signed-in user. It requires
Node 18+ and Claude Code with the Launchpointhq MCP connector. It checks a
single page of CapCut messages without printing them or sending them to the portal and stops
if the tool event or server ID cannot be verified. It then registers
`com.gigacm.launchpoint` separately from the existing Chrome runner. It
does not replace an existing LaunchAgent. After code updates, reload this
worker with `launchctl kickstart -k gui/$UID/com.gigacm.launchpoint`.
Stop it with `launchctl bootout gui/$UID/com.gigacm.launchpoint` and move
its plist out of ~/Library/LaunchAgents to keep it disabled after login.

Confirm the online indicator and check the campaign timestamps **after**
launchd starts. A successful Terminal check alone does not verify launchd.
A running worker can be online while access to a tool fails. Check
~/Library/Logs/gigacm-mcp.log for sanitized failures. Claude Code may keep
large MCP outputs in its own local tool cache. Check local Claude permissions
and use a read-only Launchpoint connection when available. Message reads
run every five minutes, analytics and application queues every 15 minutes
and Relay formats hourly. Application counts use the queue refresh in Mini
mode. Each page invokes Claude Code and uses subscription capacity. Slow
or rate-limited reads can delay refreshes. Monitor duration and usage before
leaving it running. Keep the existing audits for unlinked or stale channels.

Mini mode cannot authorize Launchpoint writes, even if the server's direct
write flag is set. This disables warm-up approvals and offboarding. Chrome
video approvals and Discord sends remain separate.

## Alternative direct server mode

Only when Mini mode is unset, the server can use Streamable HTTP with
`LAUNCHPOINT_MCP_URL` and `LAUNCHPOINT_MCP_TOKEN` from the secret store.
Leave `LAUNCHPOINT_MCP_WRITES` unset for read-only access. The value
`enabled` permits CapCut warm-up approvals and removals in direct mode.
There is no automatic switch between modes or fallback to Launchpoint REST.

## Read verification

Run `node --test test/*.test.js` for offline fixtures. Use
`zsh .agents/test-server.sh 3010` for the local sample portal. That script
intentionally strips credentials and cannot validate live connectivity.

Before cutover, verify the selected connection can call the unprefixed
`list_programs_across_brands`, `list_creators`, `list_posts`, `get_program`,
`list_relay_formats`, `list_applications` and
`internal_dashboard_list_discord_activity` tools. Check the exact program IDs
in `lp-mcp.js`. Check that the portal has password protection enabled.
Compare the campaign message timestamp and counts with a Discord audit across
two five-minute intervals. Check failed and stale indicators. Never log
message bodies, credentials or full MCP responses.

Linked campaign messages use Launchpoint MCP every five minutes. Manual
message checks run on the portal without waiting for a browser claim. Full
checks track each MCP result separately from the Mini. A failed read keeps
the last successful in-memory snapshot and never starts a browser retry.
Only linked creators with verifiable channel and author IDs can be matched.
Historical browser scores, reactions, tags and AI drafts are not refreshed
by these reads. Do not use message freshness as evidence of a new audit.

Coaches messages also use MCP. The Mini collects channel-to-category IDs
only, on request or at the next scheduled check once the map is 12 hours old.
The reader rejects a map older than 24 hours. YRI still requires the Mini
to identify Team Ty within UGC University. Discord DMs stay manual.
Slack runs hourly at :43 Chicago time, sharing the scheduled full check when
one is due. It still depends on Claude on the Mini. Welcome messages, outbound follow-ups and video approval jobs still use
Discord in Chrome.

## Reviewed Discord replies

Replies to incoming messages in Coaches and supported creator channels use
Railway's direct Launchpoint connection. The account must have permission
to read the selected channel and use the Discord send tool. The read-only
pairing checks above cannot establish send permission. The linked account
posts with an APP tag. Delegated connections require the owner's Autonomous
permission for execution. The portal requests execution only after you confirm
the reviewed reply and the live channel check passes. The portal never falls back to a Mini send on error.

**Draft in my voice** uses the built-in style for creator and coach replies.
For a temporary override, choose a private Markdown guide under **Settings →
Connections**. Use **Use default** or reload to clear it. Keep private guides
outside the repository. A supported local browser model
can draft on-device. If local AI is unavailable, cloud drafting requires both
`ANTHROPIC_API_KEY` and `DISCORD_DRAFT_MODEL` in Railway and a consent prompt
before the guide and recent context go to the cloud. Pattern filters only
remove some identifying details. Manual replies work without a model.

Review the latest message, recipient, channel and exact text before confirming.
A changed thread cancels the send. If Launchpoint returns a preview, confirm
it separately. Preview tickets expire after two minutes. Keep the private
`discord-receipts` directory on the persistent volume. When delivery is
uncertain, check the thread directly. Clearing the queue does not permit an
automatic retry.

## Write verification

Before enabling writes, validate the preview and confirmation response
schemas for `approve_onboarding_proof` and `remove_creator` with the provider
in a non-production workspace. Verify `list_onboarding_proofs` and
`preview_creator_removal` permissions. Enabling writes can start automatic
warm-up approvals on the next successful CapCut sync if enabled in Settings.
Never use a production approval or removal as a connectivity test.
If a write result is ambiguous, verify it in Launchpoint before retrying.
