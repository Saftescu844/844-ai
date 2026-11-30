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
  const fields = error as { status?: unknown; code?: unknown; headers?: Headers } | null
  const retryAfter = fields?.headers?.get?.('retry-after')
  const retryAfterMs = retryAfter == null ? null
    : /^\d+(?:\.\d+)?$/.test(retryAfter.trim()) ? Math.ceil(Number(retryAfter) * 1000)
    : Math.max(0, Date.parse(retryAfter) - Date.now())
  return {
    ...readOpenAiFailureDiagnostic(classifyFlashProviderTransportFailure(error), fields?.status, fields?.code),
    retryAfterMs: retryAfterMs !== null && Number.isFinite(retryAfterMs) ? retryAfterMs : null,
  }
}

export function stagingClassificationRetryDelay(
  failure: ReturnType<typeof describeOpenAiFailure> | null | undefined,
): number | null {
  if (!failure) return null
  const { code, retryAfterMs, transportCategory } = failure
  if (transportCategory === 'rateLimited' && code !== 'rate_limit_exceeded' && code !== 'slow_down') return null
  if (!['timeout', 'networkError', 'serverError', 'rateLimited'].includes(transportCategory)) return null
  if (retryAfterMs !== null && retryAfterMs > 5_000) return null
  return retryAfterMs ?? 1_000
}
