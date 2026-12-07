#!/bin/sh
set -eu

: "${RELAY_SMTP_HOST:=smtp.gmail.com}"
: "${RELAY_SMTP_PORT:=587}"
: "${RELAY_SMTP_USERNAME:?RELAY_SMTP_USERNAME must be configured}"
: "${RELAY_SMTP_PASSWORD:?RELAY_SMTP_PASSWORD must be configured}"
RELAY_SMTP_PASSWORD=$(printf '%s' "$RELAY_SMTP_PASSWORD" | tr -d '[:space:]')

postconf -e "myhostname = mail-relay"
postconf -e "inet_interfaces = all"
postconf -e "inet_protocols = ipv4"
postconf -e "mydestination ="
postconf -e "mynetworks = 127.0.0.0/8, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16"
postconf -e "smtpd_recipient_restrictions = permit_mynetworks, reject"
postconf -e "relayhost = [${RELAY_SMTP_HOST}]:${RELAY_SMTP_PORT}"
postconf -e "smtp_sasl_auth_enable = yes"
postconf -e "smtp_sasl_password_maps = hash:/etc/postfix/sasl_passwd"
postconf -e "smtp_sasl_security_options = noanonymous"
postconf -e "smtp_tls_security_level = encrypt"
postconf -e "smtp_tls_CAfile = /etc/ssl/certs/ca-certificates.crt"
postconf -e "smtp_tls_loglevel = 1"

sed -i 's/^smtp      inet /2525      inet /' /etc/postfix/master.cf
sed -i 's/^smtp      unix  -       -       y       -       -       smtp$/smtp      unix  -       -       n       -       -       smtp/' /etc/postfix/master.cf
printf '[%s]:%s %s:%s\n' \
    "$RELAY_SMTP_HOST" "$RELAY_SMTP_PORT" \
    "$RELAY_SMTP_USERNAME" "$RELAY_SMTP_PASSWORD" \
    > /etc/postfix/sasl_passwd
postmap hash:/etc/postfix/sasl_passwd
chmod 0600 /etc/postfix/sasl_passwd /etc/postfix/sasl_passwd.db

exec /usr/lib/postfix/sbin/master -c /etc/postfix
