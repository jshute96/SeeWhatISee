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

# When Git Bash starts a Windows program, it rewrites arguments that look
# like Unix paths, so a search for `/r/aww` would become a search for
# `C:/Program Files/Git/r/aww`. Turn that off, and convert only the
# arguments that really are paths.
export MSYS2_ARG_CONV_EXCL='*'
windows_path() {
  case "$1" in
    /*) cygpath -w "$1" ;;
    *) printf '%s\n' "$1" ;;
  esac
}
script="$(windows_path "$script")"
args=()
previous=
for arg in "$@"; do
  original="$arg"
  case "$previous" in
    --directory|--copy-to-dir) arg="$(windows_path "$arg")" ;;
    *)
      case "$arg" in
        --directory=*|--copy-to-dir=*)
          arg="${arg%%=*}=$(windows_path "${arg#*=}")" ;;
      esac ;;
  esac
  args+=("$arg")
  previous="$original"
done

for python in python3 python py; do
  if "$python" -c 'import sys; sys.exit(sys.version_info[0] < 3)' >/dev/null 2>&1; then
    exec "$python" "$script" "${args[@]}"
  fi
done
echo "Error: Python 3 not found. Install it from https://www.python.org/downloads/" >&2
exit 1
