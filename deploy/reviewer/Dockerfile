FROM debian:trixie-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates pgbouncer openssl gosu \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system todo-proxy \
    && useradd --system --gid todo-proxy --no-create-home --shell /usr/sbin/nologin todo-proxy

COPY pgbouncer.ini /etc/reviewer-pgbouncer.ini
COPY start.sh /usr/local/bin/start-reviewer

ENTRYPOINT ["/bin/sh", "/usr/local/bin/start-reviewer"]
