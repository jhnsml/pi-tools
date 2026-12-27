# @jhnsml/pi-bash-tools

## 0.2.0

### Minor Changes

- e544762: Require Pi 1.0 or newer. Only `gh` is declared to the model at startup; the other tools load on demand through `codemode` or `tool_search`. `find_replace` now reports `(no changes)` when the file is unchanged.

## 0.1.1

### Patch Changes

- a3bbb61: Store recoverable oversized tool output under Pi's agent data directory instead of the OS temporary directory.

## 0.1.0

- Initial release.
