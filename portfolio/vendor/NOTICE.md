# Native AIDLC foundation

[Command Center](../../README.md) › [Portfolio](../README.md) › Vendored code

`audit-field.ts` reuses `auditBlockField` from `awslabs/aidlc-workflows/core/tools/aidlc-lib.ts` at commit `3e614b6e55963a2d2390c4d8b0877c5a8a33bb2f` (version 2.9.0). `src/native-events.ts` is generated from that baseline’s audit taxonomy. The MIT-0 license is included.

The parser retains the first-field rule, stable chronological ordering and unknown-evidence behavior, and extends the diagnostic design to preserve runs, attempts and event provenance. No runtime metrics sender or native workflow source is modified.
