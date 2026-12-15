#!/bin/sh
# Local Docker stack. Keep the existing FPM container for idle ticks and
# healthy networks. A long-running container may retain obsolete DNS servers.
set -eu
cd "$(dirname "$0")/../.."
work=/var/www/html/actv-live
if docker exec -u www-data -w "$work" webserver_php_fpm sh -c '
    if [ "$1" != "--check" ] && ! ls data/web-push/sub-*.json >/dev/null 2>&1; then exit 0; fi
    getent hosts tpl.actv.it >/dev/null
' sh "${1:-}"; then
    exec docker exec -u www-data -e XDEBUG_MODE=off -w "$work" webserver_php_fpm php scripts/push_tick.php "$@"
fi
dns=$(awk '$1=="nameserver" && $2 ~ /^[0-9.]+$/ && $2 !~ /^127\./ {print $2;exit}' /etc/resolv.conf)
[ -n "$dns" ] || { echo "No host DNS available" >&2; exit 1; }
exec docker run --rm --pull=never --network webserver_web_network --dns "$dns" \
    -u www-data -e XDEBUG_MODE=off -v "$PWD:$work:ro" -v "$PWD/data/web-push:$work/data/web-push" \
    -w "$work" webserver-php php scripts/push_tick.php "$@"
