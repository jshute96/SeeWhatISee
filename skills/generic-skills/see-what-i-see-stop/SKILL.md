---
name: see-what-i-see-stop
description: Stop a running SeeWhatISee watch loop started by see-what-i-see-watch.
---

Stop a running SeeWhatISee watch loop started by `see-what-i-see-watch`.

This works for both streaming and polling single-shot watchers.

**Do not read the script.** Just run it, following the instructions below.

On Windows PowerShell, run scripts with Git Bash, not plain `bash`: `& "C:\Program Files\Git\bin\bash.exe" "<script>" <flags>`. If it isn't there, look for Git's folder with `where.exe git`, or tell the user to install [Git for Windows](https://git-scm.com/downloads/win).

## Steps

1. Run `./scripts/stop.sh` (relative to this skill's directory). If the error mentions a sandbox, run the script again outside the sandbox.
2. Relay the script's output to the user. It says what it found and what it did.
