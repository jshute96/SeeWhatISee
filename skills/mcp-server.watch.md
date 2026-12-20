---
name: see-what-i-see-watch
description: Watch for new captures from the SeeWhatISee Chrome extension. Each time a screenshot or HTML snapshot is taken, describe what you see and start watching for the next one.
---
Watch for new captures from the SeeWhatISee Chrome extension. Each time a screenshot or HTML snapshot is taken, describe what you see and start watching for the next one.

This runs through the **`see-what-i-see` MCP server**, which exposes the extension's captures as MCP tools (`watch`) and the `seewhatisee://captures/stream` resource. The steps below use those — your client must have that MCP server configured.

## Getting snapshots in a loop

Prefer the subscription path when the client supports it; fall back to polling otherwise.

### Subscription path (preferred)

1. Subscribe to the resource `seewhatisee://captures/stream`. Then read it once (bare, no query) to get an initial timestamp cursor: remember the `timestamp` of the latest record (or use an empty string if there are none yet).
2. Each `notifications/resources/updated` notification means at least one new capture arrived. Read `seewhatisee://captures/stream?after=<timestamp>` to read **all records** that follow that one — it returns `{ records: [...] }` in order. Process each, then remember the last record's `timestamp` as the new cursor.
3. Continue until the user tells you to stop.

### Polling path (fallback)

1. **Get a starting cursor.** Call the `watch` tool with `timeout_ms: 0`. It returns `{ records: [], after: "<timestamp>" }` immediately. Remember `after` as your cursor, even if it's an empty string.

2. **Wait for captures.** Call `watch` with `after` set to your cursor and `timeout_ms` set to `600000` (10 minutes, the maximum for `watch`). If you know your client's limit is shorter, use that instead. The call blocks until a capture arrives or it times out.

3. **Handle the result:**
   - **Capture records:** each is a JSON metadata block plus a `resource_link` per saved file, the same shape as `get_latest`. Process each one as described below, then remember the last record's `timestamp` as your new cursor.
   - **A `stopped` field**, possibly after some records: tell the user that the watch was stopped and why, and don't call `watch` again.
   - **An empty `records` list, or a timeout error:** nothing new arrived. This isn't a failure. Check the idle limit below.

4. **Go back to step 2**, unless the watch was stopped, the user tells you to stop, or it reached the idle limit.

**Idle limit:** stop after 30 minutes with no captures and no user messages. If the user asked for a different limit, use that instead. A call that ended early counts only for the time it actually ran. At the limit, call `stop_watch` instead of `watch`, then tell the user:

> The watch stopped after 30 minutes without activity. Ask me to resume it to include any captures taken since it stopped, or to start a new watch for new captures only.

**If the user asks to resume**, continue from step 2 with the cursor you have. To start a new watch, go back to step 1.

## Process each snapshot

1. [[mcp-record.template.md]]

2. [[process.template.md]]

3. **Reading the referenced files:** each file is a resource you fetch only when you need it. Read it with `resources/read` on the `uri` from its `resource_link`, or with your client's native file-read tool at the `file://` path.
