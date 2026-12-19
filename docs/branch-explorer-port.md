# Branch Explorer port

Reference: Lore Desktop commit `92d6ab9d4c71170ab5053990ddb93af5327e6811`,
`@lore-vcs/branch-visualizer` 2.3.1, MIT licensed. The retained license is in
`docs/third-party/lore-branch-visualizer-LICENSE.txt`.

## Model mapping

| Lore Desktop | Lore Portal |
| --- | --- |
| `Branch.id` | `BranchSummary.id` |
| `Branch.name` | `BranchSummary.name` |
| `Branch.latest` | `BranchSummary.latest` |
| `Branch.stack[].branch` | `BranchSummary.ancestors` |
| `Branch.stack[0].branch` | `BranchSummary.parentBranchId` |
| `Branch.stack[0].revision` | `BranchSummary.parentRevision` |
| `Branch.deleted` | `BranchSummary.deleted` |
| `Revision.revision` | `RevisionSummary.signature` |
| `Revision.metadata.branch` | `RevisionSummary.branchId` |
| `Revision.metadata.timestamp` | `RevisionSummary.timestamp` |
| `Revision.parent[]` | `RevisionSummary.parents` |

## Implemented behavior

- Official parent resolution and edge generation, including spine-edge
  suppression and branch-label-to-fork connectors.
- All branch metadata participates in parent and fork/merge classification even
  when only the current or selected branch history is drawn.
- Official node distance, extent-based lane reuse, lane height, label slot
  reservation, L/S edge routes, branch colors, node radius, stroke widths,
  archive icon grouping, and date axis data.
- The current branch loads first; selecting or double-clicking another branch
  lazily loads that branch plus its live ancestors.
- Sidebar and graph-label double-click switch the graph's current branch in
  place, matching the desktop Branch Explorer instead of navigating away.
- Left branch tree, current-path expansion, graph/tree selection linkage,
  default/current markers, resizable sidebar, Reload, New Branch, archive, and
  restore.
- Branch creation, archive, and restore through Lore gRPC. The web page does not
  run Docker or server-side builds.
- Internal `git-import-*` tombstones are excluded from the user-facing archive
  list; they are import bookkeeping and otherwise produce one archive marker per
  imported ref.
- Revisions `13, 38, 63, 88, 125, 234` in the imported demo history reserve a
  wider label gap. The gap hosts only the branch-name capsule; no synthetic
  marker is rendered there.

## Deliberate limitations

- Merge and sync-to-revision are desktop working-copy operations. Lore Portal
  has no checked-out working tree for those operations, so the web UI does not
  expose a fake action.
- Each selected branch copy is fetched completely by the current adapter. If
  very large repositories make this expensive, the next step is to add Lore
  `only_branch`, date, and anchored-length parameters to the portal API.

## Verification

- `pnpm --filter @lore-portal/web test`
- `pnpm --filter @lore-portal/server typecheck`
- `pnpm --filter @lore-portal/server exec vitest run tests/branch-operations.test.ts tests/repositories.test.ts tests/lore-protocol.test.ts`
- Local reversible smoke test: create branch from `main`, confirm it appears,
  archive it, restore it, then archive again.
