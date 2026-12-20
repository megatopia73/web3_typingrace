#!/bin/bash
set -eu
if [[ "${1:-devnet}" == "mainnet" ]]; then
  read -r -s -p 'Paste the Helius Mainnet HTTPS RPC URL (hidden): ' endpoint
  echo
  printf '%s' "$endpoint" | node server/mainnet-check.mjs --configure
  exit
fi
read -r -s -p 'Paste your Helius Devnet HTTPS RPC URL, then press Enter (hidden): ' endpoint
echo
printf '%s' "$endpoint" | node server/helius-setup.mjs
