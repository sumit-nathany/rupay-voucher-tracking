#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET="${1:-all}"

verify_web() {
  echo "==> Verifying web/ (test, lint, build)"
  (cd "$ROOT_DIR/web" && npm test && npm run lint && npm run build)
}

verify_worker() {
  echo "==> Verifying worker/ (typecheck, test, build)"
  (cd "$ROOT_DIR/worker" && npm run typecheck && npm test && npm run build)
}

case "$TARGET" in
  web)    verify_web ;;
  worker) verify_worker ;;
  all)    verify_web && verify_worker ;;
  *)
    echo "Usage: $0 [web|worker|all]" >&2
    exit 1
    ;;
esac

echo "==> Verification passed ($TARGET)"
