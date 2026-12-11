#!/usr/bin/env bash
# Thin wrapper: defer to SeeWhatISee.py in --get-latest mode, copying the
# record's files to where Gemini can read them.
#
# Gemini CLI restricts tool file reads to a workspace-named tmp dir
# under $HOME/.gemini/tmp/. The Chrome extension writes captures into
# $HOME/Downloads/SeeWhatISee/, which Gemini can't see directly, so
# --copy copies the latest record's referenced files into the workspace
# tmp dir and points the JSON paths there.
exec "$(dirname "${BASH_SOURCE[0]}")/SeeWhatISee.sh" --gemini --get-latest --copy "$@"
