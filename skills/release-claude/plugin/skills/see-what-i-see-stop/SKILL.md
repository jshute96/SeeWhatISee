---
name: see-what-i-see-stop
description: Stop the background SeeWhatISee watch loop started by /see-what-i-see-watch.
allowed-tools: "Bash(${CLAUDE_SKILL_DIR}/scripts/stop.sh:*)"
---

Stop the background SeeWhatISee watch loop started by `/see-what-i-see-watch`.

On Windows, put double quotes around script paths. If you have no `Bash` tool there, tell the user to install [Git for Windows](https://git-scm.com/downloads/win), and stop.

## Steps

1. Stop the watcher by running:
   ```
   ${CLAUDE_SKILL_DIR}/scripts/stop.sh
   ```
2. Relay the script's output to the user. It says what it found and what it did.
