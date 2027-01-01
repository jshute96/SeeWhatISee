# Codex plugin notes

Notes on the SeeWhatISee plugin for OpenAI's **Codex** CLI. Behavior here
was checked with Codex CLI 0.180.0 on Linux. Official references:

- <https://developers.openai.com/codex/skills.md>
- <https://developers.openai.com/codex/plugins/build.md>
- <https://learn.chatgpt.com/docs/agent-configuration/rules.md>

## Packaging

The release image, `skills/release-codex/`, is a marketplace holding one
plugin:

```
.agents/plugins/marketplace.json   # the marketplace; points at ./plugin
plugin/plugin.json                 # name, version, description
plugin/skills/<name>/SKILL.md
```

- Publish with `skills/copy-codex-plugin-release.sh`, which needs a
  clone of `SeeWhatISee-codex` beside this repo.
- Keep `version` in `plugin/plugin.json` the same as the other clients'
  versions, and bump them together.
- Codex copies an installed plugin to
  `~/.codex/plugins/cache/<marketplace>/<plugin>/<version>/`, so script
  paths change with each version.
- To try local changes, use
  `codex plugin marketplace add ./skills/release-codex`, then
  `codex plugin add see-what-i-see@see-what-i-see-marketplace`.

## How skills run in Codex

- Users type `$` and pick a skill. Codex can also choose one itself.
- Codex's initial skill list has names without descriptions by default,
  so the names have to show what each skill is for.
- There is no variable for the skill's directory. Codex knows each
  `SKILL.md` path, and the prompts tell it to build absolute paths.
  - Told "relative to this skill's directory", it changed to that
    directory first. The backend then missed a `.SeeWhatISee` file in the
    user's workspace.
  - An approval saved for a relative path would match a script of that
    name in any directory.
- Codex runs commands in a login shell. In the sandbox, a profile can
  print errors that have nothing to do with the script, and Codex took
  them for a failure. The prompts tell it to go by the exit code.

## The watch loop

Codex can leave a command running in a background terminal after its
turn ends. It doesn't wake up when that command prints something or exits
([openai/codex#32188](https://github.com/openai/codex/issues/32188)).

`codex queue --thread <id> --message <text>` does wake an idle session,
so the watcher uses that:

1. The skill starts `watch.sh`, which runs
   `SeeWhatISee.py --watch --loop --codex-queue --idle-minutes 120`, and
   ends its turn.
2. For each capture, the watcher sends the record to the session named
   by `CODEX_THREAD_ID`, which Codex sets for the commands it runs.
3. The message starts a turn, where the agent processes the capture.

- Waiting uses no tokens.
- Captures that arrive while the agent is busy are queued in order.
- We don't pass `--resume` to `codex queue`. It loads a session that
  isn't open, and a live session gets the message without it.
- The message arrives as if the user wrote it, but a page controls its
  own title and URL. The text around the record says that only `prompt`
  is an instruction from the user.
- A failed send is tried three times, and then the watcher exits with an
  error. Codex isn't told, since sending is what failed. `--resume` starts
  with the capture that couldn't be sent.

### Idle limit

The watch stops after 2 idle hours, like Claude's. Otherwise a forgotten
watch could act on a capture days later.

- The script does the counting (`--idle-minutes`), since nothing runs the
  agent while it waits. Claude's agent counts its `Monitor` runs instead.
- At the limit, the script saves its place for `--resume`, exits, and
  sends the session a message.
- The script can't see whether the user has been chatting with the agent,
  so the message leaves that to the agent:
  - If the user sent a message since the watcher last started or sent a
    capture, the agent starts it again with `--resume`.
  - If not, it tells the user that the watch stopped and how to resume it.

### When the watch ends

- Codex normally keeps sessions in a shared background server, so a
  watch and its session **keep running after the user quits Codex**.
  The skill tells the user this.
- With `codex --no-daemon`, quitting ends the watch.
- `watch.sh --resume` continues a watch that was killed or reached its
  idle limit.
- The Capture page and `see-what-i-see-stop` stop it as for any other
  client; see [watch-protocol.md](watch-protocol.md).

### Alternative: polling

The agent could wait on the command with `write_stdin`, for up to 5
minutes per call. That keeps the turn open and uses tokens on every
call, so we don't use it.

## Sandbox

| Skill | In the sandbox? | Why |
|-------|-----------------|-----|
| see, history | Yes | They only read, and the sandbox allows reading everywhere |
| watch | No | It writes the watch files in the capture directory, and `codex queue` writes under `~/.codex` |
| stop | No | It signals a process and deletes files outside the sandbox |

- The watch and stop prompts ask to run outside the sandbox from the
  start, and suggest a rule for just that script's path, which the user
  can approve permanently.
- Whether Codex (0.180.0) considers those requests depends on the mode.
  - In a trusted folder, it starts in **Approve for me** (approval policy
    `on-request`), which allows them.
  - In an untrusted folder, it starts with a `granular` policy that has
    `sandbox_approval` off. It rejects them without asking.
  - Codex asks about trust only in some folders, such as Git repos and ones
    with a `.codex` directory. Others are untrusted without any notice.
  - **Ask for approval** and **Approve for me** in `/permissions` change the
    policy to `on-request`, for that session only.
  - **Full Access** has no sandbox, but its `never` policy rejects
    `require_escalated`. The prompts leave it out in that mode.
  - The prompts tell the user about `/permissions` when a request is rejected.
- Don't test with `-a on-request`, which hides the default behavior. Test in
  both trusted and untrusted folders.
- An `allow` rule in `~/.codex/rules/` also lets a script run outside the
  sandbox, even in an untrusted folder. We don't suggest it:
  - The rule needs the script's full path, which has the plugin version in it,
    so it stops working after an update.
  - In an untrusted folder, it works only for commands that don't set
    `require_escalated`, and our prompts set it.
- With automatic approval review turned on, the watch started without
  asking the user.
- Don't suggest adding the capture directory to Codex's writable
  directories. Codex then creates empty `.git`, `.codex`, `.agents` and
  `.aws` directories in it, and `codex queue` still fails.

## Windows

Not tested. The watcher refuses to use a `codex.cmd` from npm, because
Windows runs batch files through `cmd.exe`, which would interpret special
characters in a capture's title or prompt. The standalone `codex.exe`
doesn't have that problem.
