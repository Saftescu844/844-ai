/**
 * Execute the bounded sequence of eligible RSS candidates.
 *
 * A skipped candidate consumes one attempt; an unhandled exception propagates
 * so configuration, persistence and unknown errors still fail closed.
 */
export async function runFlashRssStageNextAttempts<Candidate>({
  candidates,
  maxAttempts,
  processCandidate,
}: {
  candidates: readonly Candidate[]
  maxAttempts: number
  processCandidate: (
    candidate: Candidate,
    attempt: number,
  ) => Promise<'skip' | 'complete'>
}): Promise<{
  completed: boolean
  attemptedCount: number
}> {
  const boundedCandidates = candidates.slice(
    0,
    maxAttempts,
  )

  for (const [index, candidate] of boundedCandidates.entries()) {
    const outcome = await processCandidate(candidate, index + 1)

    if (outcome === 'complete') {
      return {
        completed: true,
        attemptedCount: index + 1,
      }
    }
  }

  return {
    completed: false,
    attemptedCount: boundedCandidates.length,
  }
}

const retrievalFailureReasons = [
  'invalid_registered_url', 'invalid_concrete_url', 'source_identity_mismatch',
  'redirect_without_location', 'redirect_identity_mismatch', 'redirect_limit_exceeded',
  'network_policy_blocked', 'network_error', 'timeout', 'http_error',
  'empty_content', 'content_unavailable',
] as const

export type FlashRssArticleRetrievalFailure = typeof retrievalFailureReasons[number]

export function readFlashRssArticleRetrievalFailure(output: string): FlashRssArticleRetrievalFailure | null {
  const lines = output.split(/\r?\n/)
  return retrievalFailureReasons.find(reason => lines.includes(`HTML article retrieval failed: ${reason}.`)) ?? null
}

/** Candidate-local failures are retryable on a future run. Policy and identity failures stay gated. */
export function flashRssArticleRetrievalSkipReason(reason: FlashRssArticleRetrievalFailure | null) {
  switch (reason) {
    case 'http_error': return 'article_retrieval_http_error'
    case 'network_error':
    case 'timeout':
    case 'empty_content':
    case 'content_unavailable':
      return 'article_retrieval_unavailable'
    default:
      return null
  }
}

/** A source-identity rejection is not permission to follow the new host. */
export function isFlashRssArticleRedirectIdentityMismatch(output: string): boolean {
  return output.split(/\r?\n/).includes('HTML article retrieval failed: redirect_identity_mismatch.')
}

/** Only explicit, bounded structural failures from known source adapters are skipped. */
export function isFlashRssArticleUnsupportedLayoutFailure(output: string): boolean {
  return output.split(/\r?\n/).some(line =>
    /^FLASH_(?:OPENAI|ANTHROPIC)_ARTICLE_LAYOUT_UNSUPPORTED: (?:document|canonical URL|main container|article container|headline|publication region|original publication date|description|article body)$/.test(line) ||
    /^FLASH_MICROSOFT_RESEARCH_ARTICLE_LAYOUT_UNSUPPORTED: (?:document|canonical URL|main container|headline|original publication date|article body)$/.test(line) ||
    /^FLASH_FDA_RECALL_LAYOUT_UNSUPPORTED: (?:Affected Product|What to Do|Reason for Recall|affected product list link)$/.test(line) ||
    /^FLASH_UNESCO_ARTICLE_LAYOUT_UNSUPPORTED: (?:document|main container|headline|original publication date|description|article body)$/.test(line))
}

/** Retrieval/layout failures of the one-hop paper lookup must never enter identity skip memory. */
export function isFlashRssMicrosoftPaperEvidenceUnavailable(output: string): boolean {
  return output.split(/\r?\n/).some(line =>
    /^FLASH_MICROSOFT_RESEARCH_PAPER_EVIDENCE_UNAVAILABLE:(?:retrieval_failed|unsupported_publication)$/.test(line))
}
