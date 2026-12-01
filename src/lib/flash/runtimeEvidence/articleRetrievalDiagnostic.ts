const transportCodes = [
  'EAI_AGAIN', 'ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH',
  'ENETUNREACH', 'EPIPE', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET',
  'UND_ERR_RES_CONTENT_LENGTH_MISMATCH', 'ERR_TLS_CERT_ALTNAME_INVALID',
  'CERT_HAS_EXPIRED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'DEPTH_ZERO_SELF_SIGNED_CERT', 'Z_DATA_ERROR', 'Z_BUF_ERROR',
] as const

export interface ArticleRetrievalDiagnostic {
  transportPhase: 'request' | 'response-body' | null
  transportCode: typeof transportCodes[number] | null
  httpStatus: number | null
}

export function readArticleRetrievalDiagnostic(
  phase: unknown,
  code: unknown,
  status: unknown,
): ArticleRetrievalDiagnostic {
  const transportPhase = phase === 'request' || phase === 'response-body' ? phase : null
  return {
    transportPhase,
    transportCode: transportPhase ? transportCodes.find(value => value === code) ?? null : null,
    httpStatus: typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599
      ? status : null,
  }
}

export function articleRetrievalTransportDiagnostic(
  phase: 'request' | 'response-body',
  error: unknown,
  status: number | null = null,
): ArticleRetrievalDiagnostic {
  const candidates = [
    error instanceof Error ? error.cause : null,
    error,
  ]
  for (const candidate of candidates) {
    const code = candidate instanceof Error && 'code' in candidate ? candidate.code : null
    const diagnostic = readArticleRetrievalDiagnostic(phase, code, status)
    if (diagnostic.transportCode) return diagnostic
  }
  return readArticleRetrievalDiagnostic(phase, null, status)
}
