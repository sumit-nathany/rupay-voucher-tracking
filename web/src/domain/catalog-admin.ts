/**
 * Barrel re-export of admin-only catalog curation modules.
 * Submodules import only from `./catalog-admin-shared`, never from this barrel.
 */
export {
  assertSystemAdmin,
  CatalogRuleError,
  type OfferKind,
} from './catalog-admin-shared';

export {
  closeVersion,
  correctVersion,
  createBenefit,
  createVersion,
  setCurationStatus,
} from './catalog-benefits';

export {
  changeFrequency,
  executeFrequencyChange,
  previewFrequencyChange,
  type FrequencyChangePreview,
  type WorkspaceImpact,
} from './catalog-frequency';

export {
  addCardTypes,
  createVariant,
  listCardTypeBenefits,
  listCatalogForAdmin,
  updateCardType,
  updateVariant,
  type CardTypeBenefitOption,
  type CardTypeBenefitRow,
} from './catalog-variants';
