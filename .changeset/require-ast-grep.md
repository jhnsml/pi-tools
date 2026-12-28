---
"@jhnsml/pi-bash-tools": minor
---

**Breaking change:** `ast_search` now runs `ast-grep` instead of the deprecated `sg` alias. If only `sg` is available, install or update ast-grep and check that `ast-grep --version` works on your PATH.
