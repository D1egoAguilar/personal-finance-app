#!/bin/sh
# Arranca como root solo para dar permisos al volumen de datos y luego baja al usuario "node".
set -e
if [ "$(id -u)" = "0" ]; then
  mkdir -p /app/data/backups
  chown -R node:node /app/data
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
