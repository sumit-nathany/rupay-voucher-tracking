/**
 * Barrel re-export of instance and dashboard read-query modules.
 * Submodules import only from `./instance-query-shared`, never from this barrel.
 */
export {
  viewSchema,
  type ActionQueueValues,
  type AttentionBucket,
  type AttentionBucketCounts,
  type BenefitFilterOption,
  type CategoryFilterOption,
  type DashboardExpiringSoon,
  type DashboardLifetime,
  type DashboardPeriodSummary,
  type DashboardRedeemedValues,
  type DashboardSummary,
  type Frequency,
  type HolderProgress,
  type InstanceFilterOptions,
  type InstanceListItem,
  type InstanceListPage,
  type ListInstancesInput,
  type MerchantFilterOption,
  type StatusCounts,
} from './instance-query-shared';

export { benefitOptionLabel } from './benefit-label';

export {
  getAttentionBucketCounts,
  listBenefitFilterOptions,
  listCategoryFilterOptions,
  listInstanceFilterOptions,
  listInstances,
  listInstancesPage,
  listMerchantFilterOptions,
} from './instance-list-queries';

export {
  getDashboardExpiringSoon,
  getDashboardLifetime,
  getDashboardPeriodSummary,
  getDashboardRedeemedValues,
  getDashboardSummary,
  isWorkspaceDeskEmpty,
} from './dashboard-queries';
