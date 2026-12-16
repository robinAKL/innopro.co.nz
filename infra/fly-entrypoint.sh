#!/bin/sh
# Fly's identity socket is root-only and recreated on every boot. Open it to the app's own group, then give up
# root for good before starting the app.
set -eu
if [ -S /.fly/api ]; then
  chgrp appuser /.fly/api
  chmod 0770 /.fly/api
fi
export HOME=/home/appuser
exec setpriv --reuid=appuser --regid=appuser --init-groups --inh-caps=-all --no-new-privs "$@"
