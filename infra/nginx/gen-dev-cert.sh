#!/bin/sh
# Generates a self-signed certificate for local/dev use only (git-ignored: infra/nginx/certs/).
# Production uses the ITSC-issued certificate instead.
set -eu
dir="$(dirname "$0")/certs"
mkdir -p "$dir"
openssl req -x509 -newkey rsa:2048 -nodes -days 365 \
  -subj "/CN=localhost" \
  -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" \
  -keyout "$dir/privkey.pem" -out "$dir/fullchain.pem"
echo "Wrote $dir/fullchain.pem and $dir/privkey.pem"
