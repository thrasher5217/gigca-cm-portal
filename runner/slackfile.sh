#!/bin/zsh
# Helper for the tech support job (runner/support.md). The only shell command that job may run.
#   find <name>        -> "<path> <bytes>" of the newest ~/Downloads/<name>* that Chrome saved, or NOT FOUND
#   post <url> <path>  -> POSTs that file to a Slack upload URL from slack_get_file_upload_url, prints the HTTP code
#   rm <name>          -> deletes ~/Downloads/<name>*
set -u
D="$HOME/Downloads"
name() { print -r -- "${1:t}" | tr -cd 'A-Za-z0-9._-'; }   # a bare file name, nothing else
case "${1:-}" in
  find)
    n=$(name "${2:-}"); [[ -n "$n" ]] || { echo "NOT FOUND"; exit 0; }
    f=$(ls -t "$D"/"${n%.*}"* 2>/dev/null | head -1)
    if [[ -n "$f" && -s "$f" ]]; then echo "$f $(stat -f%z "$f")"; else echo "NOT FOUND"; fi ;;
  post)
    url="${2:-}"; f="${3:-}"
    [[ "$url" == https://*.slack.com/* ]] || { echo "bad url (not a slack.com upload URL)"; exit 1; }
    [[ "$f" == "$D"/techsupport-* && -s "$f" ]] || { echo "bad file (only ~/Downloads/techsupport-* files)"; exit 1; }
    case "$f" in *.png) ct=image/png;; *.jpg|*.jpeg) ct=image/jpeg;; *) ct=image/gif;; esac
    curl -sS -m 60 -o /dev/null -w 'HTTP %{http_code}\n' -X POST -H "Content-Type: $ct" --data-binary @"$f" "$url" ;;
  rm)
    n=$(name "${2:-}"); [[ "$n" == techsupport-* ]] && rm -f "$D"/"${n%.*}"* ; echo ok ;;
  *) echo "usage: slackfile.sh find|post|rm" ;;
esac
