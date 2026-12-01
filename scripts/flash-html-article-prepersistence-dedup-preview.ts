import { readArticleRetrievalDiagnostic, type ArticleRetrievalDiagnostic } from '@/lib/flash/runtimeEvidence/articleRetrievalDiagnostic'
import { setTimeout as delay } from 'node:timers/promises'
import { stagingClassificationRetryDelay, type OpenAiFailureDiagnostic } from '@/lib/flash/resilience/openAiFailureDiagnostic'
import { formatRssHandoffArticleRetrieval, formatRssHandoffOpenAiFailure, formatRssHandoffChildFailureStage, type RssHandoffChildFailureStage } from '@/lib/flash/ingestion/rssHandoffFailureDiagnostic'
import { resolveMicrosoftResearchPaperEvidence } from '@/lib/flash/ingestion/microsoftResearchPaperEvidence'
import { assessFlashPublicationFreshness, flashPublicationTimestamp, parseFlashRssMaxAgeDays } from '@/lib/flash/ingestion/flashPublicationFreshness'
import { readFile } from 'node:fs/promises'
import { reuseFlashPairClassification } from '@/lib/flash/ingestion/flashPairClassificationReuse'
import { diagnoseRuntimeEditorialSelection, serializeEditorialDiagnostic } from '@/lib/flash/ingestion/editorialSelectionDiagnostic'
import {
  buildVerifiedFlashEditorialLexicalContent,
} from '@/lib/flash/editorialContentLexical'

import {
  FLASH_ENGINE_STAGING_RAILWAY_TARGET,
} from '@/lib/flash/jobs/queueFlashEngineEvaluationJob'

import {
  normalizeFlashHtmlArticleCandidate,
} from '@/lib/flash/ingestion/articleCandidateNormalization'
import {
  diagnoseMitPaperEvidence,
  shouldSkipUngroundedResearchBeforeProvider,
} from '@/lib/flash/ingestion/mitPaperEvidencePreflight'
import {
  evaluateFlashArticlePersistenceReadiness,
} from '@/lib/flash/ingestion/articleCandidatePersistenceReadiness'
import {
  writeFlashAiStagingHandoffArtifactOnce,
} from '@/lib/flash/ingestion/flashAiStagingHandoffFile'
import {
  buildFlashArticleCandidateFingerprints,
} from '@/lib/flash/ingestion/articleCandidateSourceFingerprint'
import {
  evaluateExplicitGroundedEventIdentity,
  type FlashExplicitEventIdentityAuthority,
} from '@/lib/flash/ingestion/explicitGroundedEventIdentity'
import {
  buildFlashGroundedEventFingerprint,
} from '@/lib/flash/ingestion/groundedEventFingerprint'
import {
  evaluateFlashArticlePrePersistenceDedupReadOnly,
} from '@/lib/flash/ingestion/payloadArticleCandidatePrePersistenceDedupReadOnly'
import type {
  FlashTargetLanguage,
} from '@/lib/flash/ingestion/flashTargetLanguage'
import {
  extractFlashHtmlArticle,
} from '@/lib/flash/ingestion/htmlArticleExtraction'
import {
  extractFlashSupportingPolicySemanticMaterial,
  type FlashSupportingPolicySemanticMaterial,
} from '@/lib/flash/ingestion/supportingPolicySemanticMaterial'
import {
  FLASH_MAX_SUPPORTING_SOURCES,
  evaluateFlashVerifiedSupportingSourcePack,
} from '@/lib/flash/ingestion/verifiedSupportingSourcePack'
import {
  retrieveFlashSource,
} from '@/lib/flash/runtimeEvidence/sourceRetriever'
import {
  evaluateFlashSourceVerification,
} from '@/lib/flash/runtimeEvidence/sourceVerificationEvidence'
import {
  createOpenAiFlashPrePersistenceClassificationSemanticProducer,
} from '@/lib/flash/semanticEvidence/openAiPrePersistenceClassificationSemanticProducer'
import {
  createOpenAiFlashPrePersistenceEditorialGenerationSemanticProducer,
} from '@/lib/flash/semanticEvidence/openAiPrePersistenceEditorialGenerationSemanticProducer'
import {
  createOpenAiFlashPrePersistenceEditorialQualityReviewSemanticProducer,
} from '@/lib/flash/semanticEvidence/openAiPrePersistenceEditorialQualityReviewSemanticProducer'
import {
  runFlashPrePersistenceClassificationSemanticProducer,
} from '@/lib/flash/semanticEvidence/prePersistenceClassificationSemanticProducer'
import {
  countFlashEditorialWords,
  type FlashPrePersistenceEditorialGenerationSemanticOutput,
} from '@/lib/flash/semanticEvidence/prePersistenceEditorialGenerationSemanticOutput'
import {
  runFlashPrePersistenceEditorialGenerationSemanticProducer,
  type FlashPrePersistenceEditorialGenerationRunMetadata,
} from '@/lib/flash/semanticEvidence/prePersistenceEditorialGenerationSemanticProducer'
import {
  evaluateFlashPrePersistenceEditorialQualityGate,
  type FlashPrePersistenceEditorialQualityGateResult,
} from '@/lib/flash/semanticEvidence/prePersistenceEditorialQualityGate'
import {
  runFlashPrePersistenceEditorialQualityReviewSemanticProducer,
  type FlashPrePersistenceEditorialQualityReviewRunMetadata,
} from '@/lib/flash/semanticEvidence/prePersistenceEditorialQualityReviewSemanticProducer'
import {
  writeFlashPrePersistenceEditorialQualityReviewRetentionDiagnosticOnce,
} from '@/lib/flash/semanticEvidence/prePersistenceEditorialQualityReviewRetentionDiagnosticFile'

function hasFlag(
  name: string,
): boolean {
  return process.argv.includes(
    name,
  )
}

function readOption(
  name: string,
): string | null {
  const index =
    process.argv.indexOf(
      name,
    )

  if (
    index < 0 ||
    !process.argv[
      index + 1
    ]
  ) {
    return null
  }

  return process.argv[
    index + 1
  ] ?? null
}

function readOptions(
  name: string,
): string[] {
  const values:
    string[] = []

  for (
    let index = 0;
    index < process.argv.length;
    index += 1
  ) {
    if (
      process.argv[index] !==
      name
    ) {
      continue
    }

    const value =
      process.argv[
        index + 1
      ]

    if (
      !value ||
      value.startsWith(
        '--',
      )
    ) {
      continue
    }

    values.push(
      value,
    )
  }

  return values
}

function parseConfirmedBodyIdentity(
  value: string | null,
):
  | {
      authority:
        FlashExplicitEventIdentityAuthority
      stableId: string
    }
  | undefined {
  if (!value) {
    return undefined
  }

  const separatorIndex =
    value.indexOf(
      ':',
    )

  if (
    separatorIndex <= 0 ||
    separatorIndex ===
      value.length - 1
  ) {
    throw new Error(
      '--confirmed-event-id must use authority:stable-id format.',
    )
  }

  const rawAuthority =
    value
      .slice(
        0,
        separatorIndex,
      )
      .trim()
      .toLowerCase()

  const stableId =
    value
      .slice(
        separatorIndex + 1,
      )
      .trim()

  let authority:
    FlashExplicitEventIdentityAuthority

  if (
    rawAuthority === 'cve' ||
    rawAuthority === 'doi' ||
    rawAuthority === 'eur-lex-celex'
  ) {
    authority =
      rawAuthority
  } else {
    throw new Error(
      '--confirmed-event-id authority must be cve, doi, or eur-lex-celex.',
    )
  }

  if (!stableId) {
    throw new Error(
      '--confirmed-event-id stable ID must not be empty.',
    )
  }

  return {
    authority,
    stableId,
  }
}

function parseTargetLanguage(
  value: string | null,
): FlashTargetLanguage {
  if (
    value === null ||
    value === 'ro'
  ) {
    return 'ro'
  }

  if (value === 'en') {
    return 'en'
  }

  throw new Error(
    '--target-language must be ro or en.',
  )
}

function printHelp(): void {
  console.log(`
Flash Engine HTML article pre-persistence dedup preview

Usage:
  PAYLOAD_DB_PUSH=false pnpm exec tsx scripts/flash-html-article-prepersistence-dedup-preview.ts \
    --source-id 4 \
    --article-url https://digital-strategy.ec.europa.eu/en/news/fourth-gpai-signatory-taskforce-meeting \
    [--supporting-url https://digital-strategy.ec.europa.eu/en/policies/contents-code-gpai] \
    [--supporting-url https://digital-strategy.ec.europa.eu/en/policies/signatory-taskforce-gpai-code-practice] \
    [--confirmed-event-id doi:10.1038/s41587-019-0105-3] \
    [--read-only-pilot] \
    [--require-grounded-event-identity] \
    [--classification-handoff-input ./tmp/ro.json] \
    [--rss-freshness-now 2026-10-26T09:00:00Z --rss-max-age-days 30] \
    [--target-language ro|en] \
    [--allow-short-draft-repair (requires --allow-provider-requests)] \
    [--allow-provider-requests --model gpt-5.6-terra] \
    [--qa-retention-diagnostic-output ./tmp/flash-ai-qa-retention-diagnostic.json] \
    [--handoff-output ./tmp/flash-ai-staging-handoff.json] \\
    [--allow-production-one-shot --expected-production-service-id <railway-service-id>]

Behavior:
  - reads one active source; allowIngestion=true is required by default
  - explicit --read-only-pilot may use an active source with allowIngestion=false without changing that source configuration
  - retrieves one same-host /en/news/... article
  - runs canonical technical source verification on the registered/concrete/final URLs and retrieval result
  - source verification confirms source identity/retrieval/content availability; it does NOT verify factual truth
  - extracts the REG-001K article fields
  - normalizes them into the REG-001L candidate contract
  - computes the deterministic REG-001N sourceFingerprint from the canonical URL
  - evaluates explicit CVE / DOI: / CELEX: identifiers from title, lead, and body plus source-adapter primary arXiv evidence
  - only one unique explicit primary identifier in title/lead/source evidence can ground event identity
  - body-only identifiers or multiple primary identifiers keep event identity pending/ambiguous
  - optional --confirmed-event-id may ground exactly one body-only identifier when the operator confirms that exact extracted authority + stable ID
  - confirmation fails closed when the extracted body identity is absent, non-unique, or does not exactly match
  - a grounded event identity produces deterministic flash-event:v1 eventFingerprint
  - no title/date/URL/fuzzy/embedding/model-derived event identity is created
  - checks the candidate read-only against existing FlashAI records
  - checks canonical source URL reuse, grounded eventFingerprint reuse, sourceFingerprint reuse, and same-language normalized title matches
  - a grounded eventFingerprint is fed into pre-persistence dedup only when event identity is grounded
  - without a grounded eventFingerprint final pre-persistence dedup remains pending
  - sourceFingerprint reuse remains only a review signal
  - evaluates persistence readiness from source verification, dedup evidence, grounded fingerprints, and optional validated classification
  - reports source-grounded values, classification, deferred decisions, blockers, and review signals
  - REG-001S classification and REG-001T editorial generation/QA are NOT requested by default
  - optional --require-grounded-event-identity fails closed before provider calls when no grounded event identity exists
  - with --allow-provider-requests and --model, resolves allowed pilons from the source configuration and requests bounded OpenAI classification first
  - provider classification runs only after source verification passes and no canonical/event duplicate blocker exists
  - --classification-handoff-input reuses bounded classification from a validated RO handoff for EN only
  - reuse requires identical source content/fingerprints and current allowed pilons; invalid input fails without reclassification
  - independent EN source verification, dedup, generation, QA and readiness still apply
  - successful strict REG-001S classification removes classification_required from persistence readiness
  - accepts zero, one, or two explicit --supporting-url values; zero preserves the original REG-001T primary-only path
  - when supporting URLs are supplied, retrieves them through the canonical retriever and requires the REG-001U verified supporting-source pack contract to pass
  - deterministically extracts bounded supporting policy semantic material only after the supporting pack passes
  - after successful classification, requests one original REG-001T editorial draft in --target-language (default ro) using the same primary source candidate, validated classification, and optional verified supporting materials
  - the generated target-language editorial must satisfy the strict 500–1000-word contract or the preview fails closed
  - logs numeric short-draft length diagnostics without draft text; ONE explicit optional repair only when primary source text passes a conservative guard
  - after successful generation, runs one bounded source-fidelity QA pass in the same target language against the same primary + supporting source set and classification
  - QA may return a shorter source-faithful diagnostic editorial rather than inventing or padding material to force the canonical minimum
  - QA retention-floor breaches are reported as structured fail-closed diagnostics; source-material sufficiency remains undetermined
  - optional --qa-retention-diagnostic-output writes only parsed/validated original + reviewed QA material when that retention breach occurs
  - the QA retention diagnostic is local-only, is not a persistence handoff, contains no raw provider output, and refuses overwrite
  - a deterministic post-QA gate reports whether the reviewed editorial satisfies the canonical 500–1000-word and basic structural bridge requirements
  - only when that gate passes, deterministically builds a verified Lexical preview from the reviewed final editorial and checks exact paragraph round-trip
  - after quality gate PASS and verified Lexical round-trip, the final QA editorial is fed into persistenceReadiness
  - generated_flash_content_required is removed only when verified final editorial content is supplied
  - optional --handoff-output writes one projection-free candidate + persistenceReadiness artifact
  - handoff export is fail-closed and refuses overwrite
  - --read-only-pilot changes no source flags and grants no ingestion/publication permission
  - does NOT create, update, or delete FlashAI
  - does NOT queue or run jobs
  - does NOT publish or unpublish

Safety:
  - execution defaults to the configured Railway STAGING main service, dedicated one-shot preview service, or Flash worker\n  - PRODUCTION read-only preview requires --allow-production-one-shot, the exact production project/environment, service name flash-rss-production-once, and an explicit matching service ID
  - PAYLOAD_DB_PUSH must be exactly false
  - OPENAI_API_KEY is read only after explicit --allow-provider-requests and a non-empty --model
`)
}

const FLASH_PRODUCTION_RAILWAY_TARGET = {
  projectId:
    '54c46ab1-ebab-491c-bdbe-571a3fce9ceb',

  environmentId:
    '12b22bbd-469f-4cb8-b418-cc2c8e40af6d',

  serviceName:
    'flash-rss-production-once',
} as const

const ALLOW_PRODUCTION_ONE_SHOT_FLAG =
  '--allow-production-one-shot'

const EXPECTED_PRODUCTION_SERVICE_ID_OPTION =
  '--expected-production-service-id'

function assertReadOnlyExecutionTarget(
  environment:
    NodeJS.ProcessEnv =
      process.env,

  allowProductionOneShot =
    false,

  expectedProductionServiceId:
    string | null =
      null,
): void {
  const mismatches:
    string[] = []

  if (allowProductionOneShot) {
    if (
      environment
        .RAILWAY_PROJECT_ID !==
      FLASH_PRODUCTION_RAILWAY_TARGET
        .projectId
    ) {
      mismatches.push(
        'RAILWAY_PROJECT_ID',
      )
    }

    if (
      environment
        .RAILWAY_ENVIRONMENT_ID !==
      FLASH_PRODUCTION_RAILWAY_TARGET
        .environmentId
    ) {
      mismatches.push(
        'RAILWAY_ENVIRONMENT_ID',
      )
    }

    if (
      environment
        .RAILWAY_SERVICE_NAME !==
      FLASH_PRODUCTION_RAILWAY_TARGET
        .serviceName
    ) {
      mismatches.push(
        'RAILWAY_SERVICE_NAME',
      )
    }

    if (
      !expectedProductionServiceId ||
      environment
        .RAILWAY_SERVICE_ID !==
      expectedProductionServiceId
    ) {
      mismatches.push(
        'RAILWAY_SERVICE_ID',
      )
    }
  } else {
    if (
      environment
        .RAILWAY_PROJECT_ID !==
      FLASH_ENGINE_STAGING_RAILWAY_TARGET
        .projectId
    ) {
      mismatches.push(
        'RAILWAY_PROJECT_ID',
      )
    }

    if (
      environment
        .RAILWAY_ENVIRONMENT_ID !==
      FLASH_ENGINE_STAGING_RAILWAY_TARGET
        .environmentId
    ) {
      mismatches.push(
        'RAILWAY_ENVIRONMENT_ID',
      )
    }

    const allowedServiceIds =
      new Set([
        FLASH_ENGINE_STAGING_RAILWAY_TARGET
          .serviceId,
        '7be51b73-dc87-4a53-9ad4-879c00aecad6',
        'd479e8ea-00a4-4b58-87a0-fc3221f4679c',
      ])

    if (
      !environment
        .RAILWAY_SERVICE_ID ||
      !allowedServiceIds.has(
        environment
          .RAILWAY_SERVICE_ID,
      )
    ) {
      mismatches.push(
        'RAILWAY_SERVICE_ID',
      )
    }
  }

  if (
    environment
      .PAYLOAD_DB_PUSH !==
    'false'
  ) {
    mismatches.push(
      'PAYLOAD_DB_PUSH',
    )
  }

  if (
    mismatches.length >
    0
  ) {
    const target =
      allowProductionOneShot
        ? 'controlled PRODUCTION one-shot'
        : 'configured read-only STAGING target'

    throw new Error(
      [
        `Flash HTML article pre-persistence dedup preview is restricted to the ${target}.`,
        `Environment mismatch: ${mismatches.join(', ')}.`,
      ].join(
        ' ',
      ),
    )
  }
}

function parsePositiveInteger(
  value: string | null,
  name: string,
): number {
  const parsed =
    Number(
      value,
    )

  if (
    !Number.isInteger(
      parsed,
    ) ||
    parsed <= 0
  ) {
    throw new Error(
      `${name} must be a positive integer.`,
    )
  }

  return parsed
}

async function createPayload() {
  const [
    payloadModule,
    configModule,
  ] =
    await Promise.all([
      import(
        'payload'
      ),
      import(
        '@payload-config'
      ),
    ])

  return payloadModule
    .getPayload({
      config:
        configModule
          .default,
    })
}

let childFailureStage: RssHandoffChildFailureStage = 'arguments'
let articleRetrievalDiagnostic: ArticleRetrievalDiagnostic | null = null
let classificationOpenAiFailure: OpenAiFailureDiagnostic | null = null

async function main() {
  if (
    hasFlag(
      '--help',
    ) ||
    hasFlag(
      '-h',
    )
  ) {
    printHelp()
    return
  }

  const allowProductionOneShot =
    hasFlag(
      ALLOW_PRODUCTION_ONE_SHOT_FLAG,
    )

  const expectedProductionServiceId =
    readOption(
      EXPECTED_PRODUCTION_SERVICE_ID_OPTION,
    )

  assertReadOnlyExecutionTarget(
    process.env,
    allowProductionOneShot,
    expectedProductionServiceId,
  )

  const sourceId =
    parsePositiveInteger(
      readOption(
        '--source-id',
      ),
      '--source-id',
    )

  const articleUrl =
    readOption(
      '--article-url',
    )

  if (!articleUrl) {
    throw new Error(
      '--article-url is required.',
    )
  }

  const supportingUrls =
    readOptions(
      '--supporting-url',
    )
      .map(
        value =>
          value.trim(),
      )
      .filter(Boolean)

  if (
    supportingUrls.length >
      FLASH_MAX_SUPPORTING_SOURCES
  ) {
    throw new Error(
      `Provide at most ${String(FLASH_MAX_SUPPORTING_SOURCES)} --supporting-url values.`,
    )
  }

  const allowProviderRequests =
    hasFlag(
      '--allow-provider-requests',
    )

  const allowShortDraftRepair =
    hasFlag(
      '--allow-short-draft-repair',
    )

  const model =
    readOption(
      '--model',
    )
      ?.trim() ??
    null

  const handoffOutput =
    readOption(
      '--handoff-output',
    )
      ?.trim() ??
    null

  const classificationHandoffInput = readOption('--classification-handoff-input')?.trim() ?? null
  if (hasFlag('--classification-handoff-input') && !classificationHandoffInput) {
    throw new Error('Classification handoff input requires a path.')
  }

  const rssFreshnessNow = readOption('--rss-freshness-now')
  const rssMaxAgeDays = readOption('--rss-max-age-days')
  let rssFreshnessPolicy: { now: number; maxAgeDays: number } | null = null
  if (hasFlag('--rss-freshness-now') || hasFlag('--rss-max-age-days')) {
    const reference = flashPublicationTimestamp(rssFreshnessNow)
    if (!rssFreshnessNow || !rssMaxAgeDays || reference === null) {
      throw new Error('RSS freshness requires both a valid UTC reference time and max-age-days.')
    }
    rssFreshnessPolicy = { now: reference, maxAgeDays: parseFlashRssMaxAgeDays(rssMaxAgeDays) }
  }

  const qaRetentionDiagnosticOutput =
    readOption(
      '--qa-retention-diagnostic-output',
    )
      ?.trim() ??
    null

  const confirmedBodyIdentity =
    parseConfirmedBodyIdentity(
      readOption(
        '--confirmed-event-id',
      ),
    )

  const targetLanguage =
    parseTargetLanguage(
      readOption(
        '--target-language',
      ),
    )

  if (classificationHandoffInput && (!allowProviderRequests || targetLanguage !== 'en')) {
    throw new Error('Classification reuse requires provider-enabled EN preparation.')
  }

  const readOnlyPilot =
    hasFlag(
      '--read-only-pilot',
    )

  const requireGroundedEventIdentity =
    hasFlag(
      '--require-grounded-event-identity',
    )

  const stagingMitEvidencePreflight =
    hasFlag(
      '--staging-mit-evidence-preflight',
    )

  const useStagingClassificationRetry = hasFlag('--staging-classification-retry')

  if (
    qaRetentionDiagnosticOutput &&
    !allowProviderRequests
  ) {
    throw new Error(
      '--qa-retention-diagnostic-output requires --allow-provider-requests.',
    )
  }

  if (allowShortDraftRepair && !allowProviderRequests) {
    throw new Error(
      '--allow-short-draft-repair requires --allow-provider-requests.',
    )
  }

  if (
    allowProviderRequests &&
    !model
  ) {
    throw new Error(
      '--model is required when --allow-provider-requests is set.',
    )
  }

  childFailureStage = 'source-lookup'
  const payload =
    await createPayload()

  const result =
    await payload.find({
      collection:
        'surse',
      depth:
        0,
      overrideAccess:
        true,
      limit:
        1,
      where: {
        and: [
          {
            id: {
              equals:
                sourceId,
            },
          },
          {
            activa: {
              equals:
                true,
            },
          },
        ],
      },
    })

  const source =
    result.docs[0]

  if (!source) {
    throw new Error(
      'No active source found for --source-id.',
    )
  }

  if (
    source.allowIngestion !==
      true &&
    !readOnlyPilot
  ) {
    throw new Error(
      'Source allowIngestion is disabled. Use --read-only-pilot only for an explicit read-only staging pilot.',
    )
  }

  if (
    readOnlyPilot &&
    source.allowIngestion !==
      true
  ) {
    console.log(
      'FLASH_READ_ONLY_PILOT_SOURCE_OVERRIDE',
    )

    console.log({
      sourceId:
        source.id,
      sourceName:
        source.nume,
      allowIngestion:
        false,
      sourceConfigurationChanged:
        false,
    })
  }

  childFailureStage = 'article-retrieval'
  const retrieval =
    await retrieveFlashSource({
      id:
        `flash-html-prepersistence-dedup:${source.id}`,
      registeredSourceUrl:
        source.url,
      concreteUrl:
        articleUrl,
    })

  const sourceVerification =
    evaluateFlashSourceVerification([
      {
        id:
          `source:${source.id}`,
        registeredSourceUrl:
          source.url,
        concreteUrl:
          articleUrl,
        finalUrl:
          retrieval.candidate
            .finalUrl,
        retrieved:
          retrieval.candidate
            .retrieved,
        contentAvailable:
          retrieval.candidate
            .contentAvailable,
      },
    ])

  if (
    !retrieval.candidate
      .retrieved ||
    !retrieval.candidate
      .contentAvailable ||
    !retrieval.textContent
  ) {
    articleRetrievalDiagnostic = retrieval.retrievalDiagnostic
      ?? (retrieval.statusCode === null ? null : readArticleRetrievalDiagnostic(null, null, retrieval.statusCode))
    throw new Error(
      `HTML article retrieval failed: ${retrieval.failureReason ?? 'content_unavailable'}.`,
    )
  }

  childFailureStage = 'article-extraction'
  const extracted =
    extractFlashHtmlArticle(
      source.url,
      retrieval.candidate
        .finalUrl ??
        articleUrl,
      retrieval.textContent,
    )

  // Source-specific evidence lookup is restricted to the existing staging worker opt-in.
  if (extracted.sourceAdapter === 'microsoft-research' && stagingMitEvidencePreflight &&
      !allowProductionOneShot && !readOnlyPilot) {
    const paper = await resolveMicrosoftResearchPaperEvidence({ sourceUrl: source.url,
      articleUrl: extracted.finalUrl, html: retrieval.textContent })
    if (paper.status === 'retrieval_failed' || paper.status === 'unsupported_publication') {
      throw new Error(`FLASH_MICROSOFT_RESEARCH_PAPER_EVIDENCE_UNAVAILABLE:${paper.status}`)
    }
    extracted.primaryEvidenceUrls = paper.primaryEvidenceUrls
    console.log(`FLASH_MICROSOFT_RESEARCH_PAPER_EVIDENCE status=${paper.status} providerCalled=false`)
  }

  const normalized =
    normalizeFlashHtmlArticleCandidate(
      {
        sourceId:
          source.id,
        sourceName:
          source.nume,
        registeredSourceUrl:
          source.url,
        sourceRole:
          source.sourceRole,
        editorialTrust:
          source.editorialTrust,
        citationMode:
          source.citationMode,
        allowAutoPublish:
          source.allowAutoPublish ===
          true,
      },
      extracted,
    )

  if (rssFreshnessPolicy) {
    const freshness = assessFlashPublicationFreshness(normalized.sourcePublicationDate, rssFreshnessPolicy)
    if (!freshness.eligible) throw new Error(`FLASH_RSS_FRESHNESS_REJECTED:${freshness.reason}`)
  }

  let supportingPolicySemanticMaterials:
    FlashSupportingPolicySemanticMaterial[] = []

  let supportingSourcePack:
    | null
    | {
        requestedUrls: string[]
        acceptableForSemanticUse: boolean
        reasons: string[]
        supportingSources: Array<{
          id: string
          sourceUrl: string
          title: string
          semanticTextLength: number
          semanticWordCount: number
        }>
      } = null

  if (
    supportingUrls.length >
    0
  ) {
    const supportingRetrievals =
      await Promise.all(
        supportingUrls.map(
          (
            supportingUrl,
            index,
          ) =>
            retrieveFlashSource({
              id:
                `flash-html-prepersistence-supporting:${String(source.id)}:${String(index + 1)}`,
              registeredSourceUrl:
                source.url,
              concreteUrl:
                supportingUrl,
            }),
        ),
      )

    const pack =
      evaluateFlashVerifiedSupportingSourcePack({
        primaryCanonicalUrl:
          normalized.canonicalUrl,
        supportingSources:
          supportingRetrievals.map(
            supportingRetrieval => ({
              ...supportingRetrieval.candidate,
              textContent:
                supportingRetrieval.textContent,
            }),
          ),
      })

    if (!pack.acceptableForSemanticUse) {
      throw new Error(
        `Supporting-source pack is not acceptable: ${pack.reasons.join(', ') || 'unknown_reason'}.`,
      )
    }

    supportingPolicySemanticMaterials =
      pack.sources.map(
        supportingSource =>
          extractFlashSupportingPolicySemanticMaterial(
            supportingSource,
          ),
      )

    supportingSourcePack = {
      requestedUrls:
        supportingUrls,
      acceptableForSemanticUse:
        pack.acceptableForSemanticUse,
      reasons:
        pack.reasons,
      supportingSources:
        supportingPolicySemanticMaterials.map(
          material => ({
            id:
              material.id,
            sourceUrl:
              material.sourceUrl,
            title:
              material.title,
            semanticTextLength:
              material.textLength,
            semanticWordCount:
              material.wordCount,
          }),
        ),
    }
  }

  const sourceFingerprints =
    buildFlashArticleCandidateFingerprints(
      normalized,
    )

  const eventIdentity =
    evaluateExplicitGroundedEventIdentity(
      normalized,
      {
        confirmedBodyIdentity,
      },
    )

  // Diagnostic-only, staging opt-in. Never substitutes for identity, dedup or writer checks.
  if (stagingMitEvidencePreflight && !allowProductionOneShot && !readOnlyPilot) {
    try {
      console.log(serializeEditorialDiagnostic(diagnoseRuntimeEditorialSelection({
        html: retrieval.textContent, candidate: normalized,
        sourceVerified: sourceVerification.sourceVerificationPassed,
        identityStatus: eventIdentity.status, assessedAt: new Date().toISOString(),
      })))
    } catch {
      console.log('FLASH_EDITORIAL_SELECTION_DIAGNOSTIC_UNAVAILABLE')
    }
  }

  const groundedEventFingerprint =
    eventIdentity.status === 'grounded' &&
    eventIdentity.identity
      ? buildFlashGroundedEventFingerprint(
          eventIdentity.identity,
        )
      : null

  const fingerprints = {
    sourceFingerprint:
      sourceFingerprints.sourceFingerprint,
    eventFingerprint:
      groundedEventFingerprint
        ?.eventFingerprint ??
      null,
    eventFingerprintStatus:
      groundedEventFingerprint
        ?.eventFingerprintStatus ??
      'pending',
  }

  if (
    requireGroundedEventIdentity &&
    !fingerprints
      .eventFingerprint
  ) {
    console.log(
      'FLASH_PREPERSISTENCE_GROUNDED_EVENT_REQUIRED_SKIP',
    )

    console.log({
      sourceId:
        source.id,
      canonicalUrl:
        normalized.canonicalUrl,
      eventIdentityStatus:
        eventIdentity.status,
      targetLanguage,
      providerRequested:
        allowProviderRequests,
      providerCalled:
        false,
    })

    throw new Error(
      'Flash pre-persistence candidate does not have a grounded event identity required by this flow.',
    )
  }

  childFailureStage = 'deduplication'
  const dedup =
    await evaluateFlashArticlePrePersistenceDedupReadOnly(
      payload,
      normalized,
      {
        eventFingerprint:
          fingerprints.eventFingerprint,
        sourceFingerprint:
          fingerprints.sourceFingerprint,
        targetLanguage,
      },
    )

  let persistenceReadiness =
    evaluateFlashArticlePersistenceReadiness({
      candidate:
        normalized,
      sourceVerification,
      dedup:
        dedup.evidence,
      sourceFingerprint:
        fingerprints.sourceFingerprint,
      eventFingerprint:
        fingerprints.eventFingerprint,
      targetLanguage,
    })

  if (
    shouldSkipUngroundedResearchBeforeProvider({
      candidate:
        normalized,
      hasGroundedEventFingerprint:
        Boolean(fingerprints.eventFingerprint),
      stagingWorkerPreflightEnabled:
        stagingMitEvidencePreflight &&
        !allowProductionOneShot &&
        !readOnlyPilot,
      hasHandoffOutput:
        Boolean(handoffOutput),
      sourceVerificationPassed:
        sourceVerification.sourceVerificationPassed,
      strongDuplicateFound:
        dedup.evidence.sourceDuplicateFound ||
        dedup.evidence.eventFingerprintDuplicateFound,
    })
  ) {
    if (normalized.sourceAdapter === 'mit-news') {
      const diagnostic = diagnoseMitPaperEvidence(retrieval.textContent, normalized.primaryEvidenceUrls ?? [])
      // Stable, single-line and content-free. No untrusted URLs or article text.
      console.log([
        'FLASH_MIT_PRIMARY_EVIDENCE_DIAGNOSTIC', `status=${diagnostic.status}`,
        `labelledLinks=${diagnostic.labelledLinkCount}`, `ambiguousParagraphs=${diagnostic.ambiguousPaperParagraphCount}`,
        `recognizedEvidence=${diagnostic.recognizedEvidenceCount}`, `identityStatus=${eventIdentity.status}`,
        'providerCalled=false',
      ].join(' '))
    } else {
      console.log(`FLASH_MICROSOFT_RESEARCH_PRIMARY_EVIDENCE_DIAGNOSTIC identityStatus=${eventIdentity.status} providerCalled=false`)
    }

    throw new Error(
      'FlashAI STAGING write input requires grounded event identity or a safe review-only pending identity.',
    )
  }

  let prePersistenceClassification:
    | null
    | {
        allowedPilons: Array<{
          id: number
          name: string
        }>
        classification: {
          pilonId: number
          flashType:
            | 'announcement'
            | 'research'
            | 'regulation'
            | 'product'
            | 'business'
            | 'incident'
            | 'update'
            | 'other'
          informationStatus:
            | 'official'
            | 'confirmed'
            | 'emerging'
            | 'preliminary'
            | 'disputed'
            | 'unverified'
          riskLevel:
            | 'low'
            | 'medium'
            | 'high'
          isHealthRelated: boolean
        }
        run: {
          stage:
            'prePersistenceClassification'
          method:
            'model' | 'reused'
          runId: string
          provider: string | null
          model: string | null
        }
      } = null

  let prePersistenceEditorialGeneration:
    | null
    | {
        editorial:
          FlashPrePersistenceEditorialGenerationSemanticOutput
        wordCount: number
        run:
          FlashPrePersistenceEditorialGenerationRunMetadata
      } = null

  let prePersistenceEditorialQualityReview:
    | null
    | {
        editorial:
          FlashPrePersistenceEditorialGenerationSemanticOutput
        wordCount: number
        run:
          FlashPrePersistenceEditorialQualityReviewRunMetadata
      } = null

  let prePersistenceEditorialQualityGate:
    FlashPrePersistenceEditorialQualityGateResult | null =
      null

  let prePersistenceEditorialLexicalContent:
    ReturnType<
      typeof buildVerifiedFlashEditorialLexicalContent
    > | null =
      null

  childFailureStage = 'classification'
  if (allowProviderRequests) {
    if (!model) {
      throw new Error(
        'OpenAI model is required.',
      )
    }

    if (
      !sourceVerification
        .sourceVerificationPassed
    ) {
      throw new Error(
        'Provider classification is blocked because source verification did not pass.',
      )
    }

    if (
      dedup.evidence
        .sourceDuplicateFound ||
      dedup.evidence
        .eventFingerprintDuplicateFound
    ) {
      throw new Error(
        'Provider classification is blocked because strong duplicate evidence exists.',
      )
    }

    const sourcePilonIds = [
      ...new Set(
        (source.pilon ?? [])
          .map(
            pilon =>
              typeof pilon ===
                'number'
                ? pilon
                : pilon.id,
          ),
      ),
    ]

    if (
      sourcePilonIds.length ===
      0
    ) {
      throw new Error(
        'Provider classification requires at least one source-configured pilon.',
      )
    }

    const allowedPilons =
      await Promise.all(
        sourcePilonIds.map(
          async pilonId => {
            const category =
              await payload.findByID({
                collection:
                  'categorii',
                id:
                  pilonId,
                depth:
                  0,
                overrideAccess:
                  true,
              })

            return {
              id:
                category.id,
              name:
                category.nume,
            }
          },
        ),
      )

    const apiKey =
      process.env
        .OPENAI_API_KEY
        ?.trim()

    if (!apiKey) {
      throw new Error(
        'OPENAI_API_KEY is not configured.',
      )
    }

    const openAiModule =
      await import(
        'openai'
      )

    const OpenAI =
      openAiModule.default

    const client =
      new OpenAI({
        apiKey,
      })

    const classificationProducer =
      createOpenAiFlashPrePersistenceClassificationSemanticProducer({
        client: useStagingClassificationRetry ? client.withOptions({ maxRetries: 0, timeout: 15_000 }) : client,
        model,
      })

    // Reuse only the validated RO handoff from this same temporary pair run.
    // Fresh source verification and dedup above still apply independently to EN.
    const reusedClassification = classificationHandoffInput
      ? reuseFlashPairClassification({
          handoff: JSON.parse(await readFile(classificationHandoffInput, 'utf8')),
          candidate: normalized,
          sourceFingerprint: fingerprints.sourceFingerprint,
          eventFingerprint: fingerprints.eventFingerprint,
          allowedPilons,
        })
      : null

    const classify = () => runFlashPrePersistenceClassificationSemanticProducer({
      producer: classificationProducer,
      input: {
        candidate: normalized,
        allowedPilons,
        runId: `flash-prepersistence-classification:${String(source.id)}:${fingerprints.sourceFingerprint.slice(0, 16)}`,
      },
    })
    let classificationResult = reusedClassification
      ? { ok: true as const, classification: reusedClassification, run: {
          stage: 'prePersistenceClassification' as const, method: 'reused' as const,
          runId: `flash-pair-classification-reuse:${String(source.id)}`,
          provider: null, model: null,
        } }
      : await classify()

    if (useStagingClassificationRetry && !classificationResult.ok) {
      const retryDelay = stagingClassificationRetryDelay(classificationResult.openAiFailure)
      if (retryDelay !== null) {
        await delay(retryDelay)
        classificationResult = await classify()
      }
    }

    if (!classificationResult.ok) {
      classificationOpenAiFailure = classificationResult.openAiFailure ?? null
      throw new Error(
        `Pre-persistence classification failed: ${classificationResult.reason}.`,
      )
    }

    prePersistenceClassification = {
      allowedPilons,
      classification:
        classificationResult.classification,
      run:
        classificationResult.run,
    }

    persistenceReadiness =
      evaluateFlashArticlePersistenceReadiness({
        candidate:
          normalized,
        sourceVerification,
        dedup:
          dedup.evidence,
        sourceFingerprint:
          fingerprints.sourceFingerprint,
        eventFingerprint:
          fingerprints.eventFingerprint,
        targetLanguage,
        validatedClassification:
          classificationResult.classification,
      })

    childFailureStage = 'editorial-generation'
    const editorialProducer =
      createOpenAiFlashPrePersistenceEditorialGenerationSemanticProducer({
        client,
        model,
      })

    const editorialResult =
      await runFlashPrePersistenceEditorialGenerationSemanticProducer({
        producer:
          editorialProducer,
        input: {
          candidate:
            normalized,
          classification:
            classificationResult.classification,
          supportingSources:
            supportingPolicySemanticMaterials,
          targetLanguage,
          allowShortDraftRepair,
          runId:
            `flash-prepersistence-editorial-${targetLanguage}:${String(source.id)}:${fingerprints.sourceFingerprint.slice(0, 16)}`,
        },
      })

    if (!editorialResult.ok) {
      if (editorialResult.lengthDiagnostic) {
        console.error('FLASH_PREPERSISTENCE_EDITORIAL_LENGTH_DIAGNOSTIC')
        console.error(JSON.stringify({
          targetLanguage,
          ...editorialResult.lengthDiagnostic,
        }))
      }
      throw new Error(
        `Pre-persistence editorial generation failed: ${editorialResult.reason}.`,
      )
    }

    prePersistenceEditorialGeneration = {
      editorial:
        editorialResult.editorial,
      wordCount:
        countFlashEditorialWords(
          editorialResult.editorial
            .editorialParagraphs,
        ),
      run:
        editorialResult.run,
    }

    const editorialQualityReviewProducer =
      createOpenAiFlashPrePersistenceEditorialQualityReviewSemanticProducer({
        client,
        model,
      })

    childFailureStage = 'editorial-quality-review'
    const editorialQualityReviewResult =
      await runFlashPrePersistenceEditorialQualityReviewSemanticProducer({
        producer:
          editorialQualityReviewProducer,
        input: {
          candidate:
            normalized,
          classification:
            classificationResult.classification,
          editorial:
            editorialResult.editorial,
          supportingSources:
            supportingPolicySemanticMaterials,
          targetLanguage,
          runId:
            `flash-prepersistence-editorial-qa-${targetLanguage}:${String(source.id)}:${fingerprints.sourceFingerprint.slice(0, 16)}`,
        },
      })

    if (!editorialQualityReviewResult.ok) {
      const diagnostics =
        editorialQualityReviewResult
          .diagnostics

      if (
        editorialQualityReviewResult.reason ===
          'invalid_output_quality_review_retention' &&
        diagnostics
      ) {
        const retentionDiagnostic = {
          code:
            'editorial_quality_review_retention_floor_breach',
          disposition:
            'fail_closed',
          sourceMaterialSufficiency:
            'undetermined',
          providerReason:
            editorialQualityReviewResult.reason,
          diagnostics,
        } as const

        console.error(
          'FLASH_PREPERSISTENCE_EDITORIAL_QUALITY_REVIEW_DIAGNOSTIC',
        )

        console.error(
          JSON.stringify(
            retentionDiagnostic,
            null,
            2,
          ),
        )

        if (
          qaRetentionDiagnosticOutput
        ) {
          const review =
            editorialQualityReviewResult
              .review

          const reviewedEditorial =
            editorialQualityReviewResult
              .reviewedEditorial

          if (
            !review ||
            !reviewedEditorial
          ) {
            throw new Error(
              'QA retention diagnostic export requires validated review material.',
            )
          }

          await writeFlashPrePersistenceEditorialQualityReviewRetentionDiagnosticOnce({
            outputPath:
              qaRetentionDiagnosticOutput,
            candidate:
              normalized,
            sourceFingerprint:
              fingerprints.sourceFingerprint,
            eventFingerprint:
              fingerprints.eventFingerprint,
            qualityReviewRun:
              editorialQualityReviewResult.run,
            diagnostics,
            originalEditorial:
              editorialResult.editorial,
            review,
            reviewedEditorial,
          })

          console.error(
            'FLASH_PREPERSISTENCE_EDITORIAL_QUALITY_REVIEW_DIAGNOSTIC_WRITTEN',
          )

          console.error(
            JSON.stringify(
              {
                outputPath:
                  qaRetentionDiagnosticOutput,
              },
              null,
              2,
            ),
          )
        }

        throw new Error(
          `Pre-persistence editorial quality review failed closed: ${retentionDiagnostic.code}.`,
        )
      }

      const diagnosticSuffix =
        diagnostics
          ? ` Diagnostics: ${JSON.stringify(diagnostics)}.`
          : ''

      throw new Error(
        `Pre-persistence editorial quality review failed: ${editorialQualityReviewResult.reason}.${diagnosticSuffix}`,
      )
    }

    prePersistenceEditorialQualityReview = {
      editorial:
        editorialQualityReviewResult.editorial,
      wordCount:
        countFlashEditorialWords(
          editorialQualityReviewResult.editorial
            .editorialParagraphs,
        ),
      run:
        editorialQualityReviewResult.run,
    }

    prePersistenceEditorialQualityGate =
      evaluateFlashPrePersistenceEditorialQualityGate(
        editorialQualityReviewResult.editorial,
      )

    if (
      prePersistenceEditorialQualityGate
        .acceptableForPersistenceBridge
    ) {
      prePersistenceEditorialLexicalContent =
        buildVerifiedFlashEditorialLexicalContent(
          editorialQualityReviewResult.editorial
            .editorialParagraphs,
        )

      persistenceReadiness =
        evaluateFlashArticlePersistenceReadiness({
          candidate:
            normalized,
          sourceVerification,
          dedup:
            dedup.evidence,
          sourceFingerprint:
            fingerprints.sourceFingerprint,
          eventFingerprint:
            fingerprints.eventFingerprint,
          targetLanguage,
          validatedClassification:
            classificationResult.classification,
          verifiedEditorial: {
            editorial:
              editorialQualityReviewResult.editorial,
            lexicalContent:
              prePersistenceEditorialLexicalContent,
          },
        })
    }
  }

  if (handoffOutput) {
    childFailureStage = 'handoff-write'
    await writeFlashAiStagingHandoffArtifactOnce({
      outputPath:
        handoffOutput,
      candidate:
        normalized,
      readiness:
        persistenceReadiness,
    })

    console.log(
      'FLASH_AI_STAGING_HANDOFF_WRITTEN',
    )

    console.log({
      outputPath:
        handoffOutput,
      canonicalUrl:
        normalized.canonicalUrl,
      eventFingerprint:
        persistenceReadiness
          .sourceGroundedValues
          .eventFingerprint,
    })
  }

  console.log(
    'FLASH_HTML_ARTICLE_PREPERSISTENCE_DEDUP_PREVIEW_OK',
  )

  console.log({
    candidate: {
      sourceId:
        normalized.sourceId,
      targetLanguage,
      sourceName:
        normalized.sourceName,
      language:
        normalized.language,
      canonicalUrl:
        normalized.canonicalUrl,
      title:
        normalized.title,
      sourcePublicationDate:
        normalized.sourcePublicationDate,
    },
    sourceVerification,
    eventIdentity,
    fingerprints,
    candidateCount:
      dedup.candidateCount,
    evidence:
      dedup.evidence,
    persistenceReadiness,
    supportingSourcePack,
    prePersistenceClassification,
    prePersistenceEditorialGeneration:
      prePersistenceEditorialGeneration
        ? {
            wordCount:
              prePersistenceEditorialGeneration
                .wordCount,
            run:
              prePersistenceEditorialGeneration
                .run,
          }
        : null,
    prePersistenceEditorialQualityReview:
      prePersistenceEditorialQualityReview
        ? {
            wordCount:
              prePersistenceEditorialQualityReview
                .wordCount,
            run:
              prePersistenceEditorialQualityReview
                .run,
          }
        : null,
    prePersistenceEditorialQualityGate,
  })

  if (
    prePersistenceEditorialGeneration
  ) {
    console.log(
      `FLASH_PREPERSISTENCE_EDITORIAL_GENERATION_${targetLanguage.toUpperCase()}`,
    )
    console.log(
      JSON.stringify(
        prePersistenceEditorialGeneration,
        null,
        2,
      ),
    )
  }

  if (
    prePersistenceEditorialQualityReview
  ) {
    console.log(
      `FLASH_PREPERSISTENCE_EDITORIAL_QUALITY_REVIEW_${targetLanguage.toUpperCase()}`,
    )
    console.log(
      JSON.stringify(
        prePersistenceEditorialQualityReview,
        null,
        2,
      ),
    )
  }

  if (
    prePersistenceEditorialQualityReview &&
    prePersistenceEditorialLexicalContent
  ) {
    console.log(
      `FLASH_PREPERSISTENCE_EDITORIAL_LEXICAL_${targetLanguage.toUpperCase()}`,
    )
    console.log(
      JSON.stringify(
        {
          editorialTitle:
            prePersistenceEditorialQualityReview
              .editorial.editorialTitle,
          paragraphCount:
            prePersistenceEditorialQualityReview
              .editorial.editorialParagraphs.length,
          content:
            prePersistenceEditorialLexicalContent,
        },
        null,
        2,
      ),
    )
  }
}

main()
  .then(
    () => {
      process.exit(
        0,
      )
    },
  )
  .catch(
    error => {
      console.error(
        'FLASH_HTML_ARTICLE_PREPERSISTENCE_DEDUP_PREVIEW_FAILED',
      )

      console.error(
        error instanceof Error
          ? error.message
          : error,
      )

      if (classificationOpenAiFailure) {
        console.error(formatRssHandoffOpenAiFailure(classificationOpenAiFailure))
      }
      if (articleRetrievalDiagnostic) {
        console.error(formatRssHandoffArticleRetrieval(articleRetrievalDiagnostic))
      }
      console.error(formatRssHandoffChildFailureStage(childFailureStage))

      process.exit(
        1,
      )
    },
  )