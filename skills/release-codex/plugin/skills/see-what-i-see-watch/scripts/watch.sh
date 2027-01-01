#!/usr/bin/env bash
# Thin wrapper: defer to SeeWhatISee.py in streaming --watch mode, and
# send each record to the Codex session that started it.
#
# Codex can leave a command running in a background terminal after its
# turn ends, but doesn't wake up when that command prints something or
# exits. --codex-queue sends each record with `codex queue`, which does
# wake the session.
#
# --idle-minutes ends a forgotten watch, which could otherwise run for as
# long as Codex's background server does. A later --idle-minutes in the
# arguments overrides it.
#
# This has to run outside Codex's sandbox: it writes the watch files in
# the capture directory, and `codex queue` writes under ~/.codex.
#
# SeeWhatISee.py lives in the see-what-i-see skill's scripts/ dir;
# reach across sibling-relative.
exec "$(dirname "${BASH_SOURCE[0]}")/../../see-what-i-see/scripts/SeeWhatISee.sh" --watch --loop --codex-queue --idle-minutes 120 "$@"
