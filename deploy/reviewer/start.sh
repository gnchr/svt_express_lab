#!/bin/sh
set -eu

runtime=/run/reviewer-db
certificate="/cert-source/${TODO_PUBLIC_HOST}.crt"
private_key="/cert-source/${TODO_PUBLIC_HOST}.key"

install -d -o todo-proxy -g todo-proxy -m 0700 "$runtime"
install -o todo-proxy -g todo-proxy -m 0600 /run/reviewer-userlist.txt "$runtime/userlist.txt"

load_certificate() {
    install -o todo-proxy -g todo-proxy -m 0600 "$certificate" "$runtime/next.crt" || return 1
    install -o todo-proxy -g todo-proxy -m 0600 "$private_key" "$runtime/next.key" || return 1
    openssl x509 -in "$runtime/next.crt" -pubkey -noout > "$runtime/cert.pub" || return 1
    openssl pkey -in "$runtime/next.key" -pubout > "$runtime/key.pub" || return 1
    cmp -s "$runtime/cert.pub" "$runtime/key.pub" || return 1
    mv -f "$runtime/next.crt" "$runtime/server.crt" || return 1
    mv -f "$runtime/next.key" "$runtime/server.key"
}

watch_certificate() {
    while kill -0 "$proxy_pid" 2>/dev/null; do
        sleep 60
        if ! cmp -s "$certificate" "$runtime/server.crt" || ! cmp -s "$private_key" "$runtime/server.key"; then
            if load_certificate; then
                kill -HUP "$proxy_pid"
            else
                printf '%s\n' 'Certificate update is incomplete; keeping the active certificate.' >&2
            fi
        fi
    done
}

load_certificate
gosu todo-proxy pgbouncer /etc/reviewer-pgbouncer.ini &
proxy_pid=$!
watch_certificate &
watcher_pid=$!

stop() {
    kill -INT "$proxy_pid" 2>/dev/null || true
    wait "$proxy_pid" || true
    exit 0
}
stop_watcher() {
    kill "$watcher_pid" 2>/dev/null || true
    wait "$watcher_pid" || true
}
trap stop TERM INT
trap stop_watcher EXIT

wait "$proxy_pid"
