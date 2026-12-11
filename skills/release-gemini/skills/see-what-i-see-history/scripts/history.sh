#!/usr/bin/env bash
# Thin wrapper: defer to SeeWhatISee.py with the caller's flags, which
# for Gemini can include --copy.
#
# Like history.sh, this forces no action: the history skill passes the
# count and filter flags itself, and --history makes a run with none of
# them an error.
#
# Copying is opt-in for history, unlike the other Gemini wrappers,
# which always copy: a listing can cover many captures, and copying
# every file of every match before knowing which ones matter is a lot
# of wasted work. The skill lists first, then re-runs with --copy for
# the records it actually wants to read.
# See ../../see-what-i-see/scripts/copy-last-snapshot.sh for why
# copying is needed at all.
#
# SeeWhatISee.py lives in the see-what-i-see skill's scripts/ dir;
# reach across sibling-relative.
exec "$(dirname "${BASH_SOURCE[0]}")/../../see-what-i-see/scripts/SeeWhatISee.sh" --gemini --history "$@"
