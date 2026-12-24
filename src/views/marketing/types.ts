/** Server contract types for the /dashboard/marketing admin UI. */

export type ProviderStatus = {
  channel: string;
  provider: string;
  configured: boolean;
  realSendEnabled: boolean;
  label: string;
  hint: string;
};

export type AutomationSettings = {
  queueEnabled: boolean;
  realSendEnabled: boolean;
  ratePerMinute: number;
  maxAttempts: number;
  quietStartHour: number;
  quietEndHour: number;
  frequencyCapPerDay: number;
};

export type Overview = {
  leads: {
    total: number;
    byStatus: Record<string, number>;
    bySource: Record<string, number>;
    consentGranted: number;
    consentRevoked: number;
    suppressed: number;
    converted: number;
  };
  campaigns: { active: number; total: number };
  messages: {
    queued: number;
    sentInternal: number;
    failed: number;
    skipped: number;
    providerConfirmedDelivered: number;
    replied: number;
  };
  conversionRate: number;
  daily: Array<{ day: string; leads: number; sent: number; delivered: number }>;
  providers: Array<ProviderStatus & { realSendEnabled: boolean }>;
  automation: AutomationSettings;
  labels: { status: Record<string, string>; source: Record<string, string> };
};

export type LeadRow = {
  id: string;
  phoneMasked: string;
  fullName: string | null;
  city: string | null;
  propertyType: string | null;
  source: string;
  status: string;
  consentStatus: string;
  consentSource: string | null;
  consentAt: string | null;
  createdAt: string;
  lastInteractionAt: string | null;
  listingUrl: string | null;
};

export type LeadsResponse = { items: LeadRow[]; total: number; page: number; pageSize: number };

export type LeadDetail = {
  lead: {
    id: string; phoneMasked: string; fullName: string | null; city: string | null;
    province: string | null; propertyType: string | null; propertyLocation: string | null;
    listingUrl: string | null; source: string; sourceRef: string | null; status: string;
    category: string | null; adminNotes: string | null; consentStatus: string;
    consentSource: string | null; consentAt: string | null; consentVersion: string | null;
    createdAt: string; lastInteractionAt: string | null;
    history: Array<{ id: string; type: string; detail: string; createdAt: string }>;
    consents: Array<{ id: string; granted: boolean; source: string; textVersion: string; channel: string; createdAt: string; actorType: string }>;
    messages: Array<{ id: string; channel: string; provider: string; status: string; toMask: string; sentAt: string | null; deliveredAt: string | null; providerStatus: string | null; lastError: string | null; createdAt: string }>;
  };
  eligibleForMarketing: boolean;
};

export type TemplateRow = {
  id: string; key: string; name: string; body: string;
  unsubscribeFooter: string; channel: string; enabled: boolean;
  isDefault: boolean; placeholders: string[]; detectedPlaceholders: string[];
  updatedAt: string;
};

export type CampaignRow = {
  id: string; name: string; status: string;
  template: { id: string; name: string; key: string };
  channels: string[];
  audienceFilter: Record<string, unknown>;
  scheduledAt: string | null; approvedAt: string | null; approved: boolean;
  eligibleCount: number; excludedCount: number; queuedCount: number;
  sentCount: number; failedCount: number; skippedCount: number; repliedCount: number;
  createdAt: string;
};

export type Eligibility = {
  audienceSize: number;
  eligible: number;
  excluded: Record<string, number>;
  sampleEligible: Array<{ id: string; phoneMasked: string; fullName: string | null; city: string | null }>;
};

export type CampaignReport = {
  campaign: {
    id: string; name: string; status: string; channels: string[]; approved: boolean;
    eligibleCount: number; excludedCount: number; queuedCount: number;
    sentCount: number; failedCount: number; skippedCount: number; repliedCount: number;
  };
  delivery: {
    internalStatuses: Record<string, number>;
    providerConfirmedDelivered: number;
    providerConfirmedFailed: number;
  };
  messages: Array<{
    id: string; channel: string; provider: string; status: string; toMask: string;
    attempts: number; lastError: string | null; providerMessageId: string | null;
    providerStatus: string | null; sentAt: string | null; deliveredAt: string | null;
    repliedAt: string | null; createdAt: string;
  }>;
  page: number; pageSize: number;
};

export type OpportunityRow = {
  id: string; sourcePlatform: string; sourceKind: string; externalUrl: string;
  title: string | null; city: string | null; district: string | null;
  propertyType: string | null; category: string | null; priceRaw: string | null;
  metaJson: string; matchedKeywords: string; status: string;
  promotedLeadId: string | null; notes: string | null; createdAt: string;
};

export type SuppressionRow = {
  id: string; phoneE164: string; leadId: string | null; reason: string;
  channel: string; source: string; createdAt: string;
};

export type AuditRow = {
  id: string; actorId: string | null; actorPhone: string | null;
  action: string; entity: string; entityId: string | null; meta: string | null;
  createdAt: string;
};
