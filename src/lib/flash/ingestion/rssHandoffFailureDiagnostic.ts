import { isFlashRssArticleUnsupportedLayoutFailure, isFlashRssMicrosoftPaperEvidenceUnavailable, readFlashRssArticleRetrievalFailure } from './flashRssStageNextAttemptRunner'

import { readOpenAiFailureDiagnostic, type OpenAiFailureDiagnostic } from '../resilience/openAiFailureDiagnostic'

import { readArticleRetrievalDiagnostic, type ArticleRetrievalDiagnostic } from '../runtimeEvidence/articleRetrievalDiagnostic'

const articleRetrievalMarker = 'FLASH_RSS_HANDOFF_ARTICLE_RETRIEVAL:'

export function formatRssHandoffArticleRetrieval(diagnostic: ArticleRetrievalDiagnostic) {
  const { transportPhase, transportCode, httpStatus } = readArticleRetrievalDiagnostic(
    diagnostic.transportPhase, diagnostic.transportCode, diagnostic.httpStatus,
  )
  return `${articleRetrievalMarker}${transportPhase ?? '-'}:${transportCode ?? '-'}:${httpStatus ?? '-'}`
}

export function readRssHandoffArticleRetrieval(stderr: string) {
  if (readRssHandoffChildFailureStage(stderr) !== 'article-retrieval') return null

  const marker = stderr.slice(-8_000).trimEnd().split(/\r?\n/).at(-2)
  if (!marker?.startsWith(articleRetrievalMarker)) return null

  const [phase, code, status] = marker.slice(articleRetrievalMarker.length).split(':')
  const diagnostic = readArticleRetrievalDiagnostic(phase, code, Number(status))
  return formatRssHandoffArticleRetrieval(diagnostic) === marker ? diagnostic : null
}

const openAiFailureMarker = 'FLASH_RSS_HANDOFF_OPENAI_FAILURE:'

export function formatRssHandoffOpenAiFailure(failure: OpenAiFailureDiagnostic) {
  return `${openAiFailureMarker}${failure.transportCategory}:${failure.httpStatus ?? '-'}:${failure.code ?? '-'}`
}

export function readRssHandoffOpenAiFailure(stderr: string) {
  if (readRssHandoffChildFailureStage(stderr) !== 'classification') return null
  const lines = stderr.slice(-8_000).trimEnd().split(/\r?\n/)
  const marker = lines.at(-2)
  if (!marker?.startsWith(openAiFailureMarker)) return null

  const [category, status, code, extra] = marker.slice(openAiFailureMarker.length).split(':')
  if (extra !== undefined || !status || !code) return null
  const failure = readOpenAiFailureDiagnostic(category, Number(status), code)
  return formatRssHandoffOpenAiFailure(failure) === marker ? failure : null
}

const childFailureStages = [
  'arguments', 'source-lookup', 'article-retrieval', 'article-extraction',
  'deduplication', 'classification', 'editorial-generation',
  'editorial-quality-review', 'handoff-write',
] as const

export type RssHandoffChildFailureStage = typeof childFailureStages[number]

const childStageMarker = 'FLASH_RSS_HANDOFF_CHILD_FAILURE_STAGE:'

export function formatRssHandoffChildFailureStage(stage: RssHandoffChildFailureStage) {
  return childStageMarker + stage
}

export function readRssHandoffChildFailureStage(stderr: string) {
  const lines = stderr.slice(-8_000).trimEnd().split(/\r?\n/)
  if (!lines.includes('FLASH_HTML_ARTICLE_PREPERSISTENCE_DEDUP_PREVIEW_FAILED')) return null

  const marker = lines.at(-1)
  return childFailureStages.find(stage => marker === formatRssHandoffChildFailureStage(stage)) ?? null
}

/** Process facts only: never serialize the child Error, signal text or captured output. */
export function summarizeRssHandoffExit(result: {
  status: number | null
  signal: string | null
  error?: { code?: string }
  stdout: string
  stderr: string
}) {
  return {
    exitCode: Number.isInteger(result.status) && result.status !== null && result.status >= 0 && result.status <= 255
      ? result.status : null,
    signalled: Boolean(result.signal),
    processError: result.error ? result.error.code === 'ENOBUFS' ? 'output_limit' : 'execution_error' : null,
    stdoutBytes: Buffer.byteLength(result.stdout, 'utf8'),
    stderrBytes: Buffer.byteLength(result.stderr, 'utf8'),
    applicationFailureMarker: result.stderr.split(/\r?\n/).includes('FLASH_HTML_ARTICLE_PREPERSISTENCE_DEDUP_PREVIEW_FAILED'),
    unsettledAwaitWarning: /^Warning: (?:Detected )?[Uu]nsettled top-level await(?: at .*)?$/m.test(result.stderr),
  }
}

/** Map captured child output to constants only. Never forward child text to logs. */
export function diagnoseRssHandoffFailure(output: string) {
  const reasons = [
    'invalid_input', 'configuration_error', 'provider_error', 'provider_output_truncated',
    'provider_refusal', 'provider_structured_output_invalid_json',
    'provider_structured_output_incomplete_json', 'provider_structured_output_non_json',
    'provider_structured_output_multiple_text_blocks', 'invalid_output',
    'invalid_output_json', 'invalid_output_shape', 'invalid_output_language',
    'invalid_output_title', 'invalid_output_paragraphs', 'invalid_output_too_short',
    'invalid_output_too_long', 'invalid_output_quality_review_retention', 'execution_error',
  ] as const
  const phases = [
    ['classification', 'Pre-persistence classification failed: '],
    ['editorial-generation', 'Pre-persistence editorial generation failed: '],
    ['editorial-quality-review', 'Pre-persistence editorial quality review failed: '],
  ] as const
  const bounded = output.slice(-16_000)
  const retrievalFailure = readFlashRssArticleRetrievalFailure(bounded)
  if (retrievalFailure) return { phase: 'article-retrieval', reason: retrievalFailure } as const
  if (isFlashRssMicrosoftPaperEvidenceUnavailable(bounded)) {
    return { phase: 'article-extraction', reason: 'article_primary_evidence_unavailable' } as const
  }
  if (isFlashRssArticleUnsupportedLayoutFailure(bounded)) {
    return { phase: 'article-extraction', reason: 'article_layout_not_supported' } as const
  }
  if (bounded.split(/\r?\n/).includes('Pre-persistence editorial quality review failed closed: editorial_quality_review_retention_floor_breach.')) {
    return { phase: 'editorial-quality-review', reason: 'invalid_output_quality_review_retention' } as const
  }
  for (const line of bounded.split(/\r?\n/)) {
    for (const [phase, prefix] of phases) {
      for (const reason of reasons) {
        if (line === `${prefix}${reason}.` ||
          (phase === 'editorial-quality-review' && line.startsWith(`${prefix}${reason}. Diagnostics: `))) {
          return { phase, reason }
        }
      }
    }
  }
  return { phase: 'unknown', reason: 'unclassified' } as const
}

export type RssHandoffFailureDiagnostic = ReturnType<typeof diagnoseRssHandoffFailure>

export function readRssHandoffEditorialReviewSkipReason(stderr: string) {
  if (readRssHandoffChildFailureStage(stderr) !== 'editorial-quality-review') return null

  const failureLine = stderr.slice(-8_000).trimEnd().split(/\r?\n/).at(-2) ?? ''
  const diagnostic = diagnoseRssHandoffFailure(failureLine)
  if (diagnostic.phase !== 'editorial-quality-review') return null

  switch (diagnostic.reason) {
    case 'provider_output_truncated':
      return 'editorial_quality_review_truncated'
    case 'invalid_output_quality_review_retention':
      return 'editorial_quality_review_retention'
    default:
      return null
  }
}
