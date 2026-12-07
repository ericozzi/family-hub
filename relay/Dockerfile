FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update \
    && apt-get install --no-install-recommends -y \
        ca-certificates \
        libsasl2-modules \
        postfix \
    && rm -rf /var/lib/apt/lists/*

COPY relay/entrypoint.sh /usr/local/bin/relay-entrypoint
RUN chmod 0755 /usr/local/bin/relay-entrypoint

EXPOSE 2525
ENTRYPOINT ["/usr/local/bin/relay-entrypoint"]
