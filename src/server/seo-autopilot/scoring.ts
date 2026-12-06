export type SeoPriorityInputs = {
  /** Potential search/business impact, 0..30. */
  impact: number;
  /** Strength of the supporting evidence, 0..25. */
  confidence: number;
  /** Number and importance of affected URLs, 0..20. */
  coverage: number;
  /** Relevance to contacts, enquiries and real listings, 0..15. */
  businessFit: number;
  /** Ease of completing a verified fix, 0..10 (higher = easier). */
  remediationEase: number;
  /** Explicit risk deduction, 0..20. */
  riskPenalty?: number;
};

export type SeoPriorityResult = SeoPriorityInputs & {
  score: number;
  explanation: string;
};

const LIMITS = {
  impact: 30,
  confidence: 25,
  coverage: 20,
  businessFit: 15,
  remediationEase: 10,
  riskPenalty: 20,
} as const;

function validateScoreInput(name: keyof typeof LIMITS, value: number): number {
  if (!Number.isFinite(value)) {
    throw new TypeError(`SEO priority input "${name}" must be a finite number`);
  }
  if (value < 0 || value > LIMITS[name]) {
    throw new RangeError(`SEO priority input "${name}" must be between 0 and ${LIMITS[name]}`);
  }
  return value;
}

/**
 * Produces an explainable internal work-priority score.
 * This score is not a Google ranking, ranking prediction, or success guarantee.
 */
export function scoreSeoPriority(input: SeoPriorityInputs): SeoPriorityResult {
  const impact = validateScoreInput("impact", input.impact);
  const confidence = validateScoreInput("confidence", input.confidence);
  const coverage = validateScoreInput("coverage", input.coverage);
  const businessFit = validateScoreInput("businessFit", input.businessFit);
  const remediationEase = validateScoreInput("remediationEase", input.remediationEase);
  const riskPenalty = validateScoreInput("riskPenalty", input.riskPenalty ?? 0);

  const gross = impact + confidence + coverage + businessFit + remediationEase;
  const score = Math.max(0, Math.min(100, Math.round(gross - riskPenalty)));
  const explanation =
    `اثر ${impact}/30، شواهد ${confidence}/25، پوشش ${coverage}/20، ` +
    `ارتباط تجاری ${businessFit}/15، سهولت اصلاح ${remediationEase}/10، ` +
    `کسر ریسک ${riskPenalty}/20؛ امتیاز اولویت داخلی ${score}/100.`;

  return {
    impact,
    confidence,
    coverage,
    businessFit,
    remediationEase,
    riskPenalty,
    score,
    explanation,
  };
}
