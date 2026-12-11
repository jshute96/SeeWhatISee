#!/usr/bin/env bash
# Run SeeWhatISee.py, which sits beside this file, with Python 3.
#
# Everywhere but Windows, that's `python3`, from the script's first line.
# Windows Python installs vary in which of `python3`, `python` and `py`
# they provide, and Windows also has a fake `python3` that only prints
# how to install Python, so Git Bash has to run each one to find out.
script="$(dirname "${BASH_SOURCE[0]}")/SeeWhatISee.py"

case "$OSTYPE" in
  msys*|cygwin*) ;;
  *) exec "$script" "$@" ;;
esac

for python in python3 python py; do
  if "$python" -c 'import sys; sys.exit(sys.version_info[0] < 3)' >/dev/null 2>&1; then
    exec "$python" "$script" "$@"
  fi
done
echo "Error: Python 3 not found. Install it from https://www.python.org/downloads/" >&2
exit 1
