---
name: see-what-i-see-stop
description: Stop a running SeeWhatISee watch started by see-what-i-see-watch.
---

Stop a running SeeWhatISee watch started by `see-what-i-see-watch`, in this session or anywhere else.

Run the script by its **absolute path**, which is this skill's directory plus the path shown below. Keep your current working directory; don't change to the skill's directory. Don't read the script first.

Judge the result by the exit code and the script's own output. In the sandbox, the user's shell profile can print unrelated errors to stderr; ignore those if the exit code is 0.

On Windows PowerShell, run scripts with Git Bash, not plain `bash`: `& "C:\Program Files\Git\bin\bash.exe" "<script>" <flags>`. If it isn't there, look for Git's folder with `where.exe git`, or tell the user to install [Git for Windows](https://git-scm.com/downloads/win).

## Steps

1. Run `scripts/stop.sh`. Run it **outside the sandbox from the start**, with `sandbox_permissions: "require_escalated"`. It can't work inside the sandbox. Set `prefix_rule` to just the script's absolute path, so the user can choose to approve it for future sessions too.
   - If this session has no sandbox (`danger-full-access`), leave out `sandbox_permissions` and `prefix_rule`. Codex rejects them there.
   - If Codex rejects the request because of the session's approval policy, the script didn't run. Tell the user to use `/permissions`, choose **Ask for approval** or **Approve for me**, and then try again.
2. Relay the script's output to the user. It says what it found and what it did.
