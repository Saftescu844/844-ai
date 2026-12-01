// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { Payload } from 'payload'
import { diagnoseRssHandoffFailure, formatRssHandoffArticleRetrieval, formatRssHandoffChildFailureStage, formatRssHandoffOpenAiFailure, readRssHandoffArticleRetrieval, readRssHandoffChildFailureStage, readRssHandoffOpenAiFailure, summarizeRssHandoffExit } from '@/lib/flash/ingestion/rssHandoffFailureDiagnostic'
import { describeOpenAiFailure, stagingClassificationRetryDelay } from '@/lib/flash/resilience/openAiFailureDiagnostic'
import { createOpenAiSemanticTextExecutor } from '@/lib/flash/semanticEvidence/openAiSemanticTextExecutor'
import { FlashRssRunDiagnostics } from '@/lib/flash/audit/flashRssRunDiagnostics'

describe('bounded RSS handoff failure diagnostics', () => {
  it('returns only the fixed stage when a child error includes sensitive text', () => {
    const stderr = [
      'FLASH_HTML_ARTICLE_PREPERSISTENCE_DEDUP_PREVIEW_FAILED',
      'private provider error',
      formatRssHandoffChildFailureStage('classification'),
      '',
    ].join('\n')
    expect(readRssHandoffChildFailureStage(stderr)).toBe('classification')
    expect(diagnoseRssHandoffFailure(stderr)).toEqual({ phase: 'unknown', reason: 'unclassified' })
  })

  it.each([
    'FLASH_RSS_HANDOFF_CHILD_FAILURE_STAGE:private-value',
    'FLASH_RSS_HANDOFF_CHILD_FAILURE_STAGE:classification:private-value',
    'FLASH_RSS_HANDOFF_CHILD_FAILURE_STAGE:classification\nprivate-value',
  ])('ignores a malformed stage record', record => {
    expect(readRssHandoffChildFailureStage(
      'FLASH_HTML_ARTICLE_PREPERSISTENCE_DEDUP_PREVIEW_FAILED\n' + record,
    )).toBeNull()
  })

  it('requires the application failure marker', () => {
    expect(readRssHandoffChildFailureStage(formatRssHandoffChildFailureStage('classification'))).toBeNull()
  })

  it('only accepts allowlisted transport details from the article retrieval child stage', () => {
    const details = { transportPhase: 'response-body', transportCode: 'UND_ERR_SOCKET', httpStatus: 200 } as const
    const stderr = [
      'FLASH_HTML_ARTICLE_PREPERSISTENCE_DEDUP_PREVIEW_FAILED',
      'HTML article retrieval failed: network_error.',
      formatRssHandoffArticleRetrieval(details),
      formatRssHandoffChildFailureStage('article-retrieval'),
    ].join('\n')
    expect(readRssHandoffArticleRetrieval(stderr)).toEqual(details)
    expect(readRssHandoffArticleRetrieval(stderr.replace('UND_ERR_SOCKET', 'private-value'))).toBeNull()
    expect(readRssHandoffArticleRetrieval(stderr.replace(':200', ':999'))).toBeNull()
    expect(readRssHandoffArticleRetrieval(stderr.replace(':200', ':200:extra'))).toBeNull()
    expect(readRssHandoffArticleRetrieval(stderr.replace('FAILURE_STAGE:article-retrieval', 'FAILURE_STAGE:classification'))).toBeNull()
    const httpOnly = { transportPhase: null, transportCode: null, httpStatus: 429 }
    expect(readRssHandoffArticleRetrieval(stderr.replace(
      formatRssHandoffArticleRetrieval(details), formatRssHandoffArticleRetrieval(httpOnly),
    ))).toEqual(httpOnly)
  })

  it('distinguishes an exit without an application failure marker without claiming its cause', () => {
    expect(summarizeRssHandoffExit({ status: 13, signal: null, stdout: '', stderr: '' })).toEqual({
      exitCode: 13, signalled: false, processError: null, stdoutBytes: 0, stderrBytes: 0,
      applicationFailureMarker: false, unsettledAwaitWarning: false,
    })
  })

  it('records bounded facts for an application error without leaking its text or error object', () => {
    const result = summarizeRssHandoffExit({ status: 1, signal: null,
      stdout: 'private provider output',
      stderr: 'FLASH_HTML_ARTICLE_PREPERSISTENCE_DEDUP_PREVIEW_FAILED\nprivate credential',
      error: Object.assign(new Error('private failure'), { code: 'private_code' }),
    })
    expect(result).toMatchObject({ exitCode: 1, applicationFailureMarker: true, processError: 'execution_error' })
    expect(JSON.stringify(result)).not.toContain('private')
  })

  it('recognizes a Node warning independently of the exit code and requires an exact marker line', () => {
    const result = summarizeRssHandoffExit({ status: 13, signal: null, stdout: '',
      stderr: 'Warning: Detected unsettled top-level await at file:///private/path.ts:2\nprefix FLASH_HTML_ARTICLE_PREPERSISTENCE_DEDUP_PREVIEW_FAILED\n',
    })
    expect(result).toMatchObject({ exitCode: 13, unsettledAwaitWarning: true, applicationFailureMarker: false })
    expect(JSON.stringify(result)).not.toContain('/private/')
  })

  it('records signal and output-limit precedence facts with UTF-8 byte counts', () => {
    expect(summarizeRssHandoffExit({ status: null, signal: 'SIGTERM', error: { code: 'ENOBUFS' }, stdout: 'ă', stderr: '' }))
      .toMatchObject({ exitCode: null, signalled: true, processError: 'output_limit', stdoutBytes: 2, stderrBytes: 0 })
  })

  it.each([-1, 256, 1.5, NaN])('rejects an invalid exit code %s', status => {
    expect(summarizeRssHandoffExit({ status, signal: null, stdout: '', stderr: '' }).exitCode).toBeNull()
  })

  it.each([
    ['FLASH_MICROSOFT_RESEARCH_PAPER_EVIDENCE_UNAVAILABLE:retrieval_failed', 'article-extraction', 'article_primary_evidence_unavailable'],
    ['FLASH_MICROSOFT_RESEARCH_PAPER_EVIDENCE_UNAVAILABLE:unsupported_publication', 'article-extraction', 'article_primary_evidence_unavailable'],
    ['FLASH_UNESCO_ARTICLE_LAYOUT_UNSUPPORTED: description', 'article-extraction', 'article_layout_not_supported'],
    ['FLASH_FDA_RECALL_LAYOUT_UNSUPPORTED: affected product list link', 'article-extraction', 'article_layout_not_supported'],
    ['Pre-persistence classification failed: invalid_input.', 'classification', 'invalid_input'],
    ['Pre-persistence editorial generation failed: provider_refusal.', 'editorial-generation', 'provider_refusal'],
    ['Pre-persistence editorial quality review failed: invalid_output_language. Diagnostics: {"private":"secret"}.', 'editorial-quality-review', 'invalid_output_language'],
    ['Pre-persistence editorial quality review failed closed: editorial_quality_review_retention_floor_breach.', 'editorial-quality-review', 'invalid_output_quality_review_retention'],
  ])('extracts constants from %s', (output, phase, reason) => {
    expect(diagnoseRssHandoffFailure(output)).toEqual({ phase, reason })
  })

  it.each([
    'FLASH_UNESCO_ARTICLE_LAYOUT_UNSUPPORTED: private_api_key',
    'FLASH_FDA_RECALL_LAYOUT_UNSUPPORTED: affected product list link with arbitrary data',
    'FDA affected product list must be an official FDA download.',
    'prefix FLASH_UNESCO_ARTICLE_LAYOUT_UNSUPPORTED: description',
    'FLASH_UNESCO_ARTICLE_LAYOUT_UNSUPPORTED: description.secret',
    'FLASH_UNESCO_ARTICLE_LAYOUT_UNSUPPORTED: canonical URL',
    'UNESCO article requires one lead.',
    'secret credentials and generated article text',
    'Pre-persistence editorial generation failed: private_api_key.',
    'prefix Pre-persistence editorial generation failed: provider_refusal.',
    'Pre-persistence editorial generation failed: provider_refusal.secret',
  ])('does not relay arbitrary or partial messages', output => {
    expect(diagnoseRssHandoffFailure(output)).toEqual({ phase: 'unknown', reason: 'unclassified' })
  })

  it('retains the OpenAI error code and status through the executor, child and audit', async () => {
    const providerError = Object.assign(new Error('private provider response'), {
      status: 429, code: 'insufficient_quota', headers: new Headers({ 'retry-after': '2' }),
    })
    const executor = createOpenAiSemanticTextExecutor({
      client: { responses: { create: vi.fn().mockRejectedValue(providerError) } },
      model: 'test',
    })
    const openAiFailure = describeOpenAiFailure(providerError)
    await expect(executor({ systemPrompt: 'system', userPrompt: 'test' })).rejects.toMatchObject({
      reason: 'provider_error', openAiFailure,
    })
    const stderr = [
      'FLASH_HTML_ARTICLE_PREPERSISTENCE_DEDUP_PREVIEW_FAILED',
      'Pre-persistence classification failed: provider_error.',
      formatRssHandoffOpenAiFailure(openAiFailure),
      formatRssHandoffChildFailureStage('classification'),
    ].join('\n')
    const parsed = readRssHandoffOpenAiFailure(stderr)
    expect(parsed).toEqual({ transportCategory: 'rateLimited', httpStatus: 429, code: 'insufficient_quota' })
    expect(readRssHandoffOpenAiFailure(stderr.replace('insufficient_quota', 'private_api_key'))).toBeNull()
    expect(readRssHandoffOpenAiFailure(stderr.replace(':429:', ':999:'))).toBeNull()
    expect(stagingClassificationRetryDelay(openAiFailure)).toBeNull()

    const update = vi.fn().mockResolvedValue({ id: 1 })
    const audit = new FlashRssRunDiagnostics(() => {})
    await audit.start({ create: vi.fn().mockResolvedValue({ id: 1 }), update } as unknown as Pick<Payload, 'create' | 'update'>, 'test', 'test')
    audit.handoffFailure(diagnoseRssHandoffFailure(stderr), parsed)
    await audit.finish(true, 'RSS_HANDOFF_FAILED')
    expect(update.mock.lastCall?.[0].data.evidenceSummary).toMatchObject({
      openAiTransportCategory: 'rateLimited', openAiHttpStatus: 429, openAiErrorCode: 'insufficient_quota',
    })
    expect(JSON.stringify(update.mock.calls)).not.toContain('private provider response')
  })

  it.each([
    [429, 'rate_limit_exceeded', '2', 2000],
    [429, 'slow_down', '120', null],
    [429, 'unknown_code', '2', null],
    [401, 'invalid_api_key', '2', null],
    [404, 'model_not_found', '2', null],
    [503, 'server_is_overloaded', null, 1000],
  ])('bounds the retry on HTTP %s and code %s', (status, code, retryAfter, delay) => {
    const headers = new Headers(retryAfter ? { 'retry-after': retryAfter } : undefined)
    expect(stagingClassificationRetryDelay(describeOpenAiFailure({ status, code, headers }))).toBe(delay)
  })

  it('keeps bounded article retrieval evidence after a later candidate succeeds', async () => {
    const update = vi.fn().mockResolvedValue({ id: 1 })
    const audit = new FlashRssRunDiagnostics(() => {})
    await audit.start({ create: vi.fn().mockResolvedValue({ id: 1 }), update } as unknown as Pick<Payload, 'create' | 'update'>, 'test', 'test')
    audit.candidate(1, 8)
    await audit.checkpoint('generation-ro')
    audit.handoffFailure(diagnoseRssHandoffFailure('HTML article retrieval failed: network_error.'), null, {
      transportPhase: 'response-body', transportCode: 'UND_ERR_SOCKET', httpStatus: 200,
    })
    audit.skipped('article_retrieval_unavailable')
    audit.candidate(2, 11)
    await audit.checkpoint('pair-persistence')
    audit.result('pair-created', { roId: 1, enId: 2 })
    await audit.finish()
    expect(update.mock.lastCall?.[0].data.evidenceSummary).toMatchObject({
      outcome: 'pair-created', articleRetrievalFailureCount: 1,
      lastArticleRetrievalSourceId: 8, lastArticleRetrievalFailureReason: 'network_error',
      lastArticleRetrievalTransportPhase: 'response-body', lastArticleRetrievalTransportCode: 'UND_ERR_SOCKET',
      lastArticleRetrievalHttpStatus: 200,
      handoffFailurePhase: null,
    })
  })

  it('persists the EN failure category, excludes child text and clears it on the next candidate', async () => {
    const create = vi.fn().mockResolvedValue({ id: 1 })
    const update = vi.fn().mockResolvedValue({ id: 1 })
    const lines: string[] = []
    const audit = new FlashRssRunDiagnostics(line => lines.push(line))
    await audit.start({ create, update } as unknown as Pick<Payload, 'create' | 'update'>, 'test', 'test')
    await audit.checkpoint('generation-en', 8)
    audit.handoffFailure(diagnoseRssHandoffFailure('Pre-persistence editorial quality review failed: provider_error. Diagnostics: private secret'))
    await audit.finish(true, 'RSS_HANDOFF_FAILED')
    expect(update.mock.lastCall?.[0].data.evidenceSummary).toMatchObject({
      stage: 'generation-en', sourceId: 8,
      handoffFailurePhase: 'editorial-quality-review', handoffFailureReason: 'provider_error',
    })
    expect(JSON.stringify({ lines, calls: update.mock.calls })).not.toContain('private secret')
    audit.candidate(2, 8)
    await audit.checkpoint('generation-ro')
    expect(update.mock.lastCall?.[0].data.evidenceSummary).toMatchObject({
      handoffFailurePhase: null, handoffFailureReason: null,
    })
  })
})
