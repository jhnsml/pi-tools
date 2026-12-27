# @jhnsml/pi-ax

## 0.2.0

### Minor Changes

- e544762: Require Pi 1.0 or newer. In codemode scripts, `tools.ax()` now resolves to a structured object with the full output instead of JSON lines; scripts that split the old text must read `content`, `data`, or `items`. Block the IPv6 cloud metadata addresses.

## 0.1.1

### Patch Changes

- a3bbb61: Store recoverable oversized tool output under Pi's agent data directory instead of the OS temporary directory.

## 0.1.0

- Initial release.
