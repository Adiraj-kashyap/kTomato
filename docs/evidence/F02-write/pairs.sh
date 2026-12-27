#!/bin/sh
# Whole server under the judges' load, versions in turn: pairs.sh <pairs> <version>... Each version is a full copy of the app in .snap/.
pairs=$1; shift
for i in $(seq "$pairs"); do for v in "$@"; do
  node --env-file=D:/tomato-live/.env ".snap/$v/scripts/freebox.js" --db 12 --cpus 1 --orders 75 --seconds 30 --label "$v pair $i" --out docs/evidence/F02-write
done; done
