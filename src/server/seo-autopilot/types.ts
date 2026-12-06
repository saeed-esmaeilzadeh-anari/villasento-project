export type SeoFindingSeverity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";

export type SeoRuleFinding = {
  ruleId: string;
  severity: SeoFindingSeverity;
  title: string;
  description: string;
  recommendation: string;
  url: string;
  evidence: Record<string, string | number | boolean | null>;
};

export type SeoPageAuditInput = {
  url: string;
  siteOrigin: string;
  status: number;
  html: string;
  sitemapListed?: boolean;
};

export type SeoPageAuditResult = {
  findings: SeoRuleFinding[];
  internalLinks: string[];
  metrics: {
    titleLength: number;
    descriptionLength: number;
    h1Count: number;
    imageCount: number;
    imagesMissingAlt: number;
    jsonLdBlocks: number;
    invalidJsonLdBlocks: number;
    internalLinks: number;
  };
};
