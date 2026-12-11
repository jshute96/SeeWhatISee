---
name: see-what-i-see-stop
description: Stop the background SeeWhatISee watch loop started by /see-what-i-see-watch.
allowed-tools: "Bash(${CLAUDE_SKILL_DIR}/scripts/stop.sh:*)"
---

Stop the background SeeWhatISee watch loop started by `/see-what-i-see-watch`.

[[windows-script.claude.template.md]]

## Steps

1. Stop the watcher by running:
   ```
   ${CLAUDE_SKILL_DIR}/scripts/stop.sh
   ```
2. Relay the script's output to the user. It says what it found and what it did.
