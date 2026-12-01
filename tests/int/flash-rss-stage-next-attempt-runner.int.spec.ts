import {
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import {
  flashRssArticleRetrievalSkipReason,
  readFlashRssArticleRetrievalFailure,
  runFlashRssStageNextAttempts,
} from '@/lib/flash/ingestion/flashRssStageNextAttemptRunner'

import {
  formatRssHandoffChildFailureStage,
  readRssHandoffEditorialReviewSkipReason,
  type RssHandoffChildFailureStage,
} from '@/lib/flash/ingestion/rssHandoffFailureDiagnostic'

function failedChildOutput(message: string, stage: RssHandoffChildFailureStage) {
  return [
    'FLASH_HTML_ARTICLE_PREPERSISTENCE_DEDUP_PREVIEW_FAILED',
    message,
    formatRssHandoffChildFailureStage(stage),
  ].join('\n')
}

describe('Flash RSS bounded stage-next attempts', () => {
  it.each([
    ['http_error', 'article_retrieval_http_error'],
    ['network_error', 'article_retrieval_unavailable'],
    ['timeout', 'article_retrieval_unavailable'],
    ['empty_content', 'article_retrieval_unavailable'],
    ['content_unavailable', 'article_retrieval_unavailable'],
    ['network_policy_blocked', null],
    ['redirect_identity_mismatch', null],
    ['invalid_concrete_url', null],
  ])('decides whether to skip a candidate after %s', (failure, skipReason) => {
    const reason = readFlashRssArticleRetrievalFailure(`HTML article retrieval failed: ${failure}.`)
    expect(reason).toBe(failure)
    expect(flashRssArticleRetrievalSkipReason(reason)).toBe(skipReason)
  })

  it('ignores partial diagnostics or unknown failures', () => {
    expect(readFlashRssArticleRetrievalFailure('HTML article retrieval failed: network_error. hidden output')).toBeNull()
    expect(readFlashRssArticleRetrievalFailure('Database credentials missing')).toBeNull()
  })

  it.each(['network_error', 'empty_content', 'http_error'])('continues to candidate 2 after %s and stops on success', async failure => {
    const visited: number[] = []
    const processCandidate = vi.fn(async (candidate: number) => {
      visited.push(candidate)
      if (candidate === 1) {
        const output = `HTML article retrieval failed: ${failure}.`
        if (flashRssArticleRetrievalSkipReason(readFlashRssArticleRetrievalFailure(output))) {
          return 'skip' as const
        }
        throw new Error(output)
      }
      return 'complete' as const
    })

    const result = await runFlashRssStageNextAttempts({
      candidates: [1, 2, 3, 4],
      maxAttempts: 3,
      processCandidate,
    })

    expect(result).toEqual({ completed: true, attemptedCount: 2 })
    expect(visited).toEqual([1, 2])
    expect(processCandidate).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['Pre-persistence editorial quality review failed: provider_output_truncated.', 'editorial_quality_review_truncated'],
    ['Pre-persistence editorial quality review failed closed: editorial_quality_review_retention_floor_breach.', 'editorial_quality_review_retention'],
  ])('moves to the next candidate after a bounded editorial review rejection', async (message, skipReason) => {
    const stderr = failedChildOutput(message, 'editorial-quality-review')
    expect(readRssHandoffEditorialReviewSkipReason(stderr)).toBe(skipReason)
    expect(readRssHandoffEditorialReviewSkipReason(failedChildOutput(message, 'editorial-generation'))).toBeNull()
    expect(readRssHandoffEditorialReviewSkipReason(message)).toBeNull()

    const processCandidate = vi.fn(async (candidate: number) => {
      if (candidate === 2) return 'complete' as const
      if (readRssHandoffEditorialReviewSkipReason(stderr) === skipReason) return 'skip' as const
      throw new Error('Unrecognized failure')
    })
    await expect(runFlashRssStageNextAttempts({ candidates: [1, 2, 3], maxAttempts: 3, processCandidate }))
      .resolves.toEqual({ completed: true, attemptedCount: 2 })
    expect(processCandidate).toHaveBeenCalledTimes(2)
  })

  it('keeps provider errors and truncated generation outside the editorial review skip policy', () => {
    expect(readRssHandoffEditorialReviewSkipReason(failedChildOutput(
      'Pre-persistence editorial quality review failed: provider_error.', 'editorial-quality-review',
    ))).toBeNull()
    expect(readRssHandoffEditorialReviewSkipReason(failedChildOutput(
      'Pre-persistence editorial generation failed: provider_output_truncated.', 'editorial-generation',
    ))).toBeNull()
  })

  it('does not exceed maxAttempts=3 when every candidate is skipped', async () => {
    const processCandidate = vi.fn(async () => 'skip' as const)
    const result = await runFlashRssStageNextAttempts({
      candidates: [1, 2, 3, 4, 5],
      maxAttempts: 3,
      processCandidate,
    })
    expect(result).toEqual({ completed: false, attemptedCount: 3 })
    expect(processCandidate).toHaveBeenCalledTimes(3)
  })

  it('propagates unknown errors rather than skipping another candidate', async () => {
    const processCandidate = vi.fn(async () => {
      throw new Error('Unexpected database failure')
    })
    await expect(
      runFlashRssStageNextAttempts({
        candidates: [1, 2, 3],
        maxAttempts: 3,
        processCandidate,
      }),
    ).rejects.toThrow('Unexpected database failure')
    expect(processCandidate).toHaveBeenCalledTimes(1)
  })
})
