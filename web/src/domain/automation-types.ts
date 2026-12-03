export class ValidationError extends Error {}

// ── Types and Views ──────────────────────────────────────────────────────────

export interface PortalAccountView {
  id: string;
  workspaceId: string;
  label: string;
  phoneNumber: string | null;
  active: boolean;
  automationEnabled: boolean;
  status: 'connected' | 'paused' | 'credentials_expired' | 'challenge_required' | 'portal_changed' | 'needs_attention';
  hasCredentials: boolean;
  lastConfirmedOrderAt: string | null;
  lastCheckedAt: string | null;
  statusDetailCode: string | null;
  cooldownUntil: string | null;
  createdAt: string;
  updatedAt: string;
  mappingsCount: number;
  rulesCount: number;
}

export {
  PORTAL_STATUS_EXPLANATIONS,
  PORTAL_STATUS_RESOLUTIONS,
  getPortalStatusExplanation,
  getPortalStatusResolution,
} from '@/lib/portal-status';

export interface PortalCardMappingView {
  id: string;
  workspaceId: string;
  portalAccountId: string;
  cardId: string;
  cardName: string;
  holderName: string;
  last4: string | null;
  portalCardId: string | null;
  portalCardbinId: string | null;
  portalCardLabel: string | null;
  paymentDetails: {
    mode: 'full' | 'saved_card';
    maskedCardNumber: string | null;
    expirySummary: string | null;
    hasCvv: boolean;
    nameOnCard: string | null;
  } | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OrderingRuleView {
  id: string;
  workspaceId: string;
  portalAccountId: string;
  name: string;
  enabled: boolean;
  priority: number;
  createdAt: string;
  updatedAt: string;
  cardIds: string[];
  benefitIds: string[];
  optionDefaults: Array<{ benefitId: string; optionId: string }>;
}

export interface AttemptView {
  id: string;
  workspaceId: string;
  portalAccountId: string;
  portalAccountLabel: string;
  ruleId: string | null;
  ruleName: string | null;
  instanceId: string;
  benefitType: string;
  benefitProvider: string | null;
  exactBenefit: string;
  cardName: string;
  cardLast4: string;
  holderName: string;
  state: 'reserved' | 'submitting' | 'confirmed' | 'failed_pre_submit' | 'uncertain' | 'resolved_no_order' | 'cancelled';
  reservedAt: string;
  submissionStartedAt: string | null;
  finishedAt: string | null;
  bookingReference: string | null;
  failureCode: string | null;
}

export interface CandidateNomination {
  candidate: {
    instanceId: string;
    cardId: string;
    benefitId: string;
    orderDeadline: string;
    chosenOptionId: string | null;
    portalCardId: string | null;
    portalCardbinId: string | null;
    ruleId: string | null;
    rulePriority: number;
    portalAccountId: string;
  };
}

export interface AutomationSettingsView {
  enabled: boolean;
  whatsappPhoneNumber: string | null;
  telegramChatId: string | null;
  updatedAt: string;
}
