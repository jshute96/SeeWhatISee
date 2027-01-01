#!/usr/bin/env bash
# Thin wrapper: defer to SeeWhatISee.py with the caller's flags.
#
# Unlike the other wrappers this one forces no action: the history
# skill passes --limit / --all / --search / --filter_site /
# --filter_time itself. --history makes a run with none of them an
# error, since the backend would otherwise describe the newest capture.
#
# SeeWhatISee.py lives in the see-what-i-see skill's scripts/ dir;
# reach across sibling-relative.
exec "$(dirname "${BASH_SOURCE[0]}")/../../see-what-i-see/scripts/SeeWhatISee.sh" --history "$@"
