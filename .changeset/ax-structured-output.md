---
"@jhnsml/pi-ax": minor
---

Require Pi 1.0 or newer. In codemode scripts, `tools.ax()` now resolves to a structured object with the full output instead of JSON lines; scripts that split the old text must read `content`, `data`, or `items`. Block the IPv6 cloud metadata addresses.
