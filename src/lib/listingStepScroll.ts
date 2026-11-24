/**
 * Returns whether a mounted listing wizard should reset the page scroll
 * after its active step changes. A null previous step represents first mount.
 */
export function shouldScrollToTopOnListingStepChange(
  previousStep: number | null,
  nextStep: number,
): boolean {
  return previousStep !== null && previousStep !== nextStep;
}
