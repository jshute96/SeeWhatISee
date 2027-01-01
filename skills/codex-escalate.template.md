Run it **outside the sandbox from the start**, with `sandbox_permissions: "require_escalated"`. It can't work inside the sandbox. Set `prefix_rule` to just the script's absolute path, so the user can choose to approve it for future sessions too.
   - If this session has no sandbox (`danger-full-access`), leave out `sandbox_permissions` and `prefix_rule`. Codex rejects them there.
   - If Codex rejects the request because of the session's approval policy, the script didn't run. Tell the user to use `/permissions`, choose **Ask for approval** or **Approve for me**, and then try again.
