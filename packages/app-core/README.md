# @sage/app-core

Pure TypeScript port of the AppKit-free Swift module `apps/mac/Sources/SageTalkCore`, for the
Linux (Electron) app's main process. No Electron imports; Node built-ins only where the Swift
code touches the file system or a process.

## Conventions

- One module per Swift file, kebab-case (`SidecarClient.swift` -> `src/sidecar-client.ts`), split
  further only to stay under ~400 lines. Tests mirror `apps/mac/Tests/SageTalkCoreTests` one file
  per Swift test file (`test/<module>.test.ts`).
- Wire types come from `packages/sidecar/src/protocol.ts` (`import type`), never redeclared.
  Decoding is a zod schema checked against that type with `satisfies z.ZodType<T>`; zod strips
  unknown keys, so `schema.parse(x)` strictly equal to `x` is the Codable round-trip test.
- Optional members keep the three states Swift spells with `Settable`: absent (leave alone),
  `null` (remove), value (set). Use `.exactOptional()` (and `.nullable().exactOptional()`).
- Immutable state: models expose readonly snapshots and replace them on change; observers use
  `subscribe(listener) => unsubscribe`.
- Platform paths, persistence (Swift `UserDefaults`) and side effects (trash, opening URLs) are
  injected through the small interfaces in `src/platform.ts`, never hard-coded.
- Durations are milliseconds. Swift `async` actors become classes with Promise methods; Swift
  task cancellation becomes an `AbortSignal`.
- No em dashes anywhere.

## Scripts

    pnpm --filter @sage/app-core typecheck
    pnpm --filter @sage/app-core test
    pnpm --filter @sage/app-core coverage
