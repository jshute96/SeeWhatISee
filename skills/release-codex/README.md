<p><img src="https://github.com/jshute96/SeeWhatISee/blob/main/src/icons/icon-128.png?raw=true" alt="icon"></p>

# SeeWhatISee Codex Plugin

## Chrome extension

SeeWhatISee is the ultimate Chrome extension screenshot tool for agentic coding: Share screenshots, HTML, or selected text with your coding agent, CLI or web.

**[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/seewhatisee/mdfeigicgahogllcdiibkeidfllhddae).**

> [!TIP]
> Pin the extension on your toolbar using **Pin to toolbar** on the **Manage extension** page, or using the "Extensions" (puzzle piece) toolbar icon.

Learn more at https://github.com/jshute96/SeeWhatISee.
Development happens in that repository.  Issues and PRs should be filed in that repository.

This GitHub project is the released version of the SeeWhatISee plugin for
[Codex](https://developers.openai.com/codex).

## Codex skills

Codex skills start with `$`. Type `$see` to list these skills, and pick one:

- `$see-what-i-see` — read the latest snapshot and describe it
- `$see-what-i-see-watch` — watch for new snapshots to appear in the background, and then look at them when they appear
- `$see-what-i-see-stop` — stop a running watch loop
- `$see-what-i-see-history` — find and analyze past snapshots

If you've added a prompt with the snapshot, the agent will follow it.

You can also add prompts after the commands above and they'll be applied
on each snapshot. For example,

- `$see-what-i-see` `What font is the heading on this page?`
- `$see-what-i-see-watch` `Just report the snapshot filenames`

A watch can keep running after you close Codex. Use `$see-what-i-see-stop` to
stop it, or the extension's *Capture* page. It also stops after 2 hours with no
captures or messages. (You can ask for a different idle limit.)

To continue a watch that reached its idle limit, ask to resume it. That includes
any snapshots taken since.

## Installation

Add the marketplace and install the plugin:

```bash
codex plugin marketplace add jshute96/SeeWhatISee-codex
codex plugin add see-what-i-see@see-what-i-see-marketplace
```

Then start a new Codex session.

- To update, use `codex plugin marketplace upgrade see-what-i-see-marketplace`.
- To uninstall, use `codex plugin remove see-what-i-see@see-what-i-see-marketplace`.

### Permissions for watching

Starting or stopping a watch runs a script outside Codex's sandbox. That only
works in modes that allow it, such as these. Use `/permissions` to choose one.

- **Ask for approval**: Codex asks you to approve the script. You can choose to
  always allow it. Codex may ask again after the plugin updates.
- **Approve for me**: Codex reviews the script itself, and asks you only if it
  looks unsafe. This is the default in folders you've told Codex to trust.

In folders that you haven't trusted, Codex starts in a mode that rejects the
script without asking you.

Without one of these modes, you can still use `$see-what-i-see` to read snapshots
one at a time, and `$see-what-i-see-history` to find past ones.

### Requirements

- Python 3. On a Mac, `xcode-select --install` includes it. On Windows,
  install it from [python.org](https://www.python.org/downloads/).
- On Windows, [Git for Windows](https://git-scm.com/downloads/win).
- For watching, a Codex CLI version that has the `codex queue` command. On
  Windows, install the standalone Codex CLI, not the npm package.

## Development

This GitHub project stores the released version of the Codex plugin.
It is a mirror: every file here is copied out of `skills/release-codex/` in the
development project, https://github.com/jshute96/SeeWhatISee, so edit it there.

This project can be used alone for experimentation.

## License

The extension and skills are MIT-licensed (see `LICENSE`).
