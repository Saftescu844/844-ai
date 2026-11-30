import {
  classifyFlashProviderTransportFailure,
  finiteStatus,
  type FlashProviderTransportFailureCategory,
} from './providerTransportFailure'

const knownCodes = [
  'invalid_api_key', 'incorrect_api_key', 'model_not_found', 'permission_denied',
  'insufficient_permissions', 'organization_deactivated', 'invalid_request_error',
  'invalid_json_schema', 'unsupported_parameter', 'unsupported_value',
  'insufficient_quota', 'credit_balance_exhausted', 'billing_hard_limit_reached',
  'rate_limit_exceeded', 'slow_down', 'server_is_overloaded', 'server_error',
] as const

const transportCategories = [
  'timeout', 'rateLimited', 'serverError', 'clientError', 'networkError', 'unknown',
] as const satisfies readonly FlashProviderTransportFailureCategory[]

export function readOpenAiFailureDiagnostic(category: unknown, status: unknown, code: unknown) {
  return {
    transportCategory: transportCategories.find(value => value === category) ?? 'unknown',
    httpStatus: finiteStatus(status),
    code: knownCodes.find(value => value === code) ?? null,
  }
}

export type OpenAiFailureDiagnostic = ReturnType<typeof readOpenAiFailureDiagnostic>

export function describeOpenAiFailure(error: unknown) {
  const fields = error as { status?: unknown; code?: unknown } | null
  return readOpenAiFailureDiagnostic(classifyFlashProviderTransportFailure(error), fields?.status, fields?.code)
}

const marker = 'FLASH_OPENAI_CLASSIFICATION_FAILURE '

export function formatOpenAiClassificationFailure(failure: OpenAiFailureDiagnostic) {
  return marker + JSON.stringify(failure)
}

export function parseOpenAiClassificationFailure(stderr: string) {
  const lines = stderr.trimEnd().split(/\r?\n/)
  const line = lines.at(-1)
  if (!line?.startsWith(marker) || !['Pre-persistence classification failed: provider_error.', 'FLASH_RSS_PRODUCTION_ONE_SHOT_FAILED'].includes(lines.at(-2) ?? '')) {
    return null
  }
  try {
    const value = JSON.parse(line.slice(marker.length))
    const failure = readOpenAiFailureDiagnostic(value.transportCategory, value.httpStatus, value.code)
    return formatOpenAiClassificationFailure(failure) === line ? failure : null
  } catch {
    return null
  }
}
