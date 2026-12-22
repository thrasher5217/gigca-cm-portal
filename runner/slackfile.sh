#!/bin/zsh
# Only files exported by the current support job may be found, uploaded or removed.
set -u
job="${GIGACM_SUPPORT_JOB:-}"
[[ "$job" =~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' ]] || exit 1
D="$HOME/Downloads"
n="${2:-}"
if [[ "${1:-}" == post ]]; then
  f="${3:-}"
  n="${f:t}"
  [[ "$f" == "$D/$n" ]] || exit 1
fi
prefix="techsupport-$job-"
[[ "$n" == "$prefix"* && "${n#$prefix}" =~ '^[1-9][0-9]*\.gif$' ]] || exit 1
f="$D/$n"
[[ ! -L "$f" ]] || exit 1
case "${1:-}" in
  find)
    if [[ -f "$f" && -s "$f" ]]; then echo "$f $(stat -f%z "$f")"; else echo "NOT FOUND"; fi ;;
  post)
    url="$2"
    [[ "$url" =~ '^https://([a-zA-Z0-9-]+\.)+slack\.com/' && -f "$f" && -s "$f" ]] || exit 1
    curl -sS -m 60 -o /dev/null -w 'HTTP %{http_code}\n' -X POST -H 'Content-Type: image/gif' --data-binary @"$f" "$url" ;;
  rm)
    rm -f "$f"; echo ok ;;
  *) exit 1 ;;
esac
