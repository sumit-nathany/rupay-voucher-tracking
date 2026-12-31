# Slop audit follow-up

Review notes for candidates remaining after commit `37806df`. These are
investigation items, with no approval to remove the code. The scan looked for
direct symbol references across tracked source, scripts and configuration.
It cannot establish whether older deployed clients, forks or external consumers
still use an export. Recheck against the current commit before acting.

## Server Actions

Fourteen wrappers have no direct repository callers. Their bodies total 53
lines including declarations and closing braces. Removal could break older
clients calling a deployed action. Check deployment compatibility and external
usage before removing them. Preserve domain authorization and tenant isolation.

| File | Candidates | Context |
| --- | --- | --- |
| [catalog-admin.ts](../web/src/actions/catalog-admin.ts) | `createBenefitAction`, `createVersionAction`, `changeFrequencyAction`, `closeVersionAction`, `setCurationStatusAction` | Older catalog mutation entry points. Check admin clients and domain callers. |
| [instance-queries.ts](../web/src/actions/instance-queries.ts) | `listInstancesAction`, `getDashboardSummaryAction`, `listBenefitFilterOptionsAction`, `listCategoryFilterOptionsAction`, `listMerchantFilterOptionsAction` | Read wrappers alongside newer page-loading and filter actions. Check old page clients. |
| [instances.ts](../web/src/actions/instances.ts) | `skipInstanceAction`, `getInstanceOptionsAction` | Instance operations. Check older drawer clients and workflow behavior. |
| [generation.ts](../web/src/actions/generation.ts) | `ensureInstancesAction` | Explicit generation entry point alongside page-load generation. Check callers that rely on cooldown invalidation. |
| [benefit-values.ts](../web/src/actions/benefit-values.ts) | `checkIsSystemAdminAction` | Admin status query. Verify any older admin UI before removal. |

## Worker

[askLlmToAdvancePayment](../worker/src/llm-gateway-agent.ts#L839) spans 188
lines and has no direct repository caller. It concerns payment automation,
so review worker entry points, dynamic loading, deployed versions and operational
dependencies before deciding whether to remove it. Its result interface may
be removable with it if no consumers remain.

## UI primitives

Seven exports have no consumers outside their defining files in the scan.
These are standard reusable primitives. Keeping them avoids unnecessary churn.

- [card.tsx](../web/src/components/ui/card.tsx) — `CardFooter`
- [dialog.tsx](../web/src/components/ui/dialog.tsx) — `DialogTrigger`, `DialogClose`
- [popover.tsx](../web/src/components/ui/popover.tsx) — `PopoverAnchor`
- [sheet.tsx](../web/src/components/ui/sheet.tsx) — `SheetClose`
- [tooltip.tsx](../web/src/components/ui/tooltip.tsx) — `TooltipPortal`, `TooltipArrow`

## Review checklist

1. Check imports, aliases, scripts, build entry points, dynamic loading and
   any documented external usage.
2. Check deployed-client compatibility for Server Actions and operational
   dependencies for worker code.
3. If removal is justified, run the relevant web or worker verification suite.
   Keep any tests that cover active behavior.
