import { parse, type DefaultTreeAdapterMap } from 'parse5'
import type { Surse } from '@/payload-types'
import type { FlashNormalizedArticleCandidate } from './articleCandidateNormalization'
import { FLASH_DISCOVERY_CATALOG } from './flashDiscoveryCatalog'
import { flashPublicationTimestamp } from './flashPublicationFreshness'
import { assessFlashRssIngestionSource, parseFlashRssCandidates, type FlashRssCandidate, type FlashRssIngestionSourcePlan } from './rssCandidateIngestion'
import { fetchFlashRssFeedXml } from './rssFeedRetriever'

export const COMMISSION_SOURCE_ID = 4
const commission = FLASH_DISCOVERY_CATALOG.find(source => source.key === 'ec-ai')!

type Node = DefaultTreeAdapterMap['node']
type Element = DefaultTreeAdapterMap['element']
const attr = (n: Element, key: string) => n.attrs.find(a => a.name === key)?.value
const hasClass = (n: Element, value: string) => (attr(n, 'class') ?? '').split(/\s+/).includes(value)
const excluded = (n: Element) => ['script', 'style', 'template', 'noscript', 'nav', 'footer', 'aside', 'figure', 'figcaption'].includes(n.tagName) || attr(n, 'hidden') !== undefined || attr(n, 'aria-hidden') === 'true'
function elements(n: Node): Element[] {
  if ('tagName' in n && excluded(n)) return []
  return [...('tagName' in n ? [n] : []), ...('childNodes' in n ? n.childNodes.flatMap(elements) : [])]
}
function text(n: Node): string {
  if (n.nodeName === '#text') return (n as DefaultTreeAdapterMap['textNode']).value
  if ('tagName' in n && excluded(n)) return ''
  if ('tagName' in n && n.tagName === 'br') return ' '
  return 'childNodes' in n ? n.childNodes.map(text).join('') : ''
}
const clean = (n: Node) => text(n).replace(/\s+/g, ' ').trim()
function commissionNewsUrl(value: string): string | null {
  try {
    const url = new URL(value, commission.sourceUrl)
    if (url.origin !== new URL(commission.sourceUrl).origin || url.username || url.password ||
        !/^\/en\/news\/[a-z0-9]+(?:-[a-z0-9]+)*\/?$/.test(url.pathname)) return null
    return url.origin + url.pathname.replace(/\/$/, '')
  } catch {
    return null
  }
}

export function planProductionCommissionSource(source: Surse): FlashRssIngestionSourcePlan | null {
  if (source.id !== COMMISSION_SOURCE_ID || source.url !== commission.sourceUrl ||
      source.discoveryMethod !== 'html' || source.discoveryUrl !== commission.discoveryUrl ||
      source.activa !== true || source.allowIngestion !== true || source.allowAutoPublish !== false ||
      source.sourceRole !== 'primary' || source.editorialTrust !== 'high') return null
  return assessFlashRssIngestionSource({ ...source, feedRSS: commission.discoveryUrl })
}

/** The verified notice may enter editorial review with its event identity pending. */
export function isCommissionReviewNotice(candidate: FlashNormalizedArticleCandidate): boolean {
  return candidate.sourceId === COMMISSION_SOURCE_ID && candidate.sourceRole === 'primary' &&
    candidate.editorialTrust === 'high' && candidate.allowAutoPublish === false &&
    /^news article$/i.test(candidate.contentType ?? '') &&
    candidate.canonicalUrl === commissionNewsUrl(candidate.canonicalUrl)
}

/** Visible dates only. A modified timestamp never substitutes for original publication. */
export function institutionalPublicationDate(value: string): string {
  const m = /^(\d{1,2}) ([A-Za-z]+) (\d{4})$/.exec(value.trim())
  const months = ['january','february','march','april','may','june','july','august','september','october','november','december']
  const month = m ? months.indexOf(m[2]!.toLowerCase()) + 1 : 0
  const result = m && month ? `${m[3]}-${String(month).padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : ''
  if (flashPublicationTimestamp(result) === null) throw new Error('Institutional publication date is invalid or missing.')
  return result
}
function parseCommissionCandidates(plan: FlashRssIngestionSourcePlan, html: string, maxItems: number): FlashRssCandidate[] {
  if (plan.feedUrl !== commission.discoveryUrl) throw new Error('Unsupported Commission listing.')
  const all = elements(parse(html))
  const main = all.filter(n => n.tagName === 'main')
  if (main.length !== 1) throw new Error('Institutional listing requires one main container.')
  const cards = elements(main[0]!).filter(n => hasClass(n, 'ecl-content-item'))
  const seen = new Set<string>(), candidates: FlashRssCandidate[] = []
  for (const card of cards.slice(0, 50)) {
    const nodes = elements(card)
    const links = nodes.filter(n => n.tagName === 'a').map(n => ({ n, url: commissionNewsUrl(attr(n, 'href') ?? '') })).filter(x => x.url)
    const urls = [...new Set(links.map(x => x.url!))]
    if (urls.length !== 1 || seen.has(urls[0]!)) continue
    const titleNode = nodes.find(n => hasClass(n, 'ecl-content-block__title'))
    const title = titleNode ? clean(titleNode) : ''
    if (!title) continue
    const dateNodes = nodes.filter(n => hasClass(n, 'ecl-content-block__primary-meta-item'))
    const dates = dateNodes.map(clean).filter(t => /^\d{1,2} [A-Za-z]+ \d{4}$/.test(t))
    let publishedAt: string | null = null, invalid = false
    if (dates.length === 1) {
      try { publishedAt = `${institutionalPublicationDate(dates[0]!)}T00:00:00.000Z` } catch { invalid = true }
    } else if (dates.length > 1) invalid = true
    seen.add(urls[0]!)
    candidates.push({ sourceId: plan.sourceId, sourceName: plan.sourceName, sourceRole: plan.sourceRole,
      editorialTrust: plan.editorialTrust, citationMode: plan.citationMode, feedUrl: plan.feedUrl,
      title, concreteUrl: urls[0]!, publishedAt, ...(invalid ? { publicationDateInvalid: true as const } : {}), summary: null })
  }
  return candidates.slice(0, maxItems)
}

export async function discoverProductionFlashCandidates(plan: FlashRssIngestionSourcePlan, maxItems: number, fetchImpl?: typeof fetch) {
  if (!plan.feedUrl) return []
  const isCommission = plan.sourceId === COMMISSION_SOURCE_ID
  const document = await fetchFlashRssFeedXml({ feedUrl: plan.feedUrl,
    registeredSourceUrl: plan.registeredSourceUrl, fetchImpl, documentType: isCommission ? 'html' : 'rss' })
  if (isCommission) return parseCommissionCandidates(plan, document, maxItems)
  return (await parseFlashRssCandidates(plan, document, { maxItems })).candidates
}
