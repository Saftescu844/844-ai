import { describe, expect, it } from 'vitest'
import { extractFlashHtmlArticle } from '../../src/lib/flash/ingestion/htmlArticleExtraction'
import { normalizeFlashHtmlArticleCandidate } from '../../src/lib/flash/ingestion/articleCandidateNormalization'
import type { FlashHtmlListingSource } from '../../src/lib/flash/ingestion/htmlListingCandidateIngestion'

const googleUrl = 'https://research.google/blog/learning-interactives/'
const mitUrl = 'https://news.mit.edu/2026/instructmesh-1001'
// Synthetic fixtures model the observed source structure without copying article bodies.
const google = `<!doctype html><html lang="en"><head></head><body>
<nav><p>Navigation</p></nav><main id="page-content"><h1>Learning &amp; practice</h1>
<div class="basic-hero--blog-detail__description"><p>September 17, 2026</p><p>Authors</p></div>
<div class="blog-summary__summary"><p>A teacher-facing research prototype.</p></div>
<div class="quick-links"><a href="https://arxiv.org/abs/2609.20738v2?utm_source=test#paper">Tech report</a></div>
<div class="blog-detail-wrapper"><div class="rich-text"><h2>Study</h2>
<p>A small <strong>pilot</strong> reports feedback &mdash; not proven learning gains.<script>throw Error('must not run')</script></p>
<div><p>Further evaluation is planned.<br>Results are preliminary.</p></div></div>
<div class="caption"><p>Image caption</p></div><figure><div class="rich-text"><p>Figure text</p></div></figure>
<div class="rich-text"><h2>Acknowledgements</h2><p>Thanks to the contributors.</p>
<h2>Next steps</h2><p>Another study is needed.</p>
<p hidden>Hidden text</p><p aria-hidden="true">Hidden accessibility text</p>
<aside><p>Recommendations</p></aside></div></div></main><footer><p>Footer</p></footer></body></html>`
const mit = `<!doctype html><html lang="en-US"><head><meta name="description" content="A model-editing research tool."></head><body>
<main><article><h1>A 3D tool</h1><time datetime="2026-10-01T22:00:00Z">October 1, 2026</time>
<div class="news-article--images-gallery--nav"><p>Gallery navigation</p></div>
<div class="news-article--content--body--inner"><div><p>A prototype edits <em>3D</em> models.</p>
<p>Limitations remain.</p><p>The researchers’ work was supported, in part, by a grant.</p></div></div>
<p class="article-links">Paper: <a href="https://arxiv.org/abs/2608.28534">paper</a></p>
</article></main><article class="news-article--recent-news--teaser"><p>Unrelated news</p></article></body></html>`
function source(url: string): FlashHtmlListingSource {
  return { sourceId: 5, sourceName: 'Test source', registeredSourceUrl: new URL(url).origin,
    sourceRole: 'primary', editorialTrust: 'standard', citationMode: 'paraphrase', allowAutoPublish: false }
}
function extract(url: string, html: string) {
  return extractFlashHtmlArticle(new URL(url).origin, url, html)
}

describe('Google Research and MIT article adapters', () => {
  it('isolates Google body, decodes entities and keeps acknowledgements separately', () => {
    const article = extract(googleUrl, google)
    expect(article.title).toBe('Learning & practice')
    expect(article.bodyParagraphs).toEqual([
      'A small pilot reports feedback — not proven learning gains.',
      'Further evaluation is planned. Results are preliminary.',
      'Another study is needed.',
    ])
    expect(article.provenanceParagraphs).toEqual(['Thanks to the contributors.'])
    expect(article.leadKind).toBe('article-summary')
    expect(article.primaryEvidenceUrls).toEqual(['https://arxiv.org/abs/2609.20738'])
    expect(article.bodyText).toBe(article.bodyParagraphs.join('\n\n'))
  })
  it('accepts Google Paper as a primary arXiv label while ignoring secondary arXiv citations', () => {
    const paperGoogle = google
      .replace('>Tech report</a>', '>Paper</a>')
      .replace(
        '<p>A small <strong>pilot</strong> reports feedback &mdash; not proven learning gains.',
        '<p>A small <strong>pilot</strong> reports feedback &mdash; not proven learning gains. <a href="https://arxiv.org/abs/1811.03604">prior work</a>',
      )

    const article = extract(googleUrl, paperGoogle)

    expect(article.primaryEvidenceUrls).toEqual([
      'https://arxiv.org/abs/2609.20738',
    ])
  })

  it('accepts a primary Google Paper link to the official NBER working paper', () => {
    const html = google
      .replace(
        'https://arxiv.org/abs/2609.20738v2?utm_source=test#paper',
        'https://www.nber.org/papers/w35720?utm_source=test#study',
      )
      .replace('>Tech report</a>', '>Paper</a>')
    const article = extract(googleUrl, html)
    expect(article.primaryEvidenceUrls).toEqual([
      'https://www.nber.org/papers/w35720',
    ])
    expect(normalizeFlashHtmlArticleCandidate(source(googleUrl), article).primaryEvidenceUrls)
      .toEqual(article.primaryEvidenceUrls)
  })

  it.each([
    'http://www.nber.org/papers/w35720',
    'https://user:password@www.nber.org/papers/w35720',
    'https://www.nber.org:8443/papers/w35720',
    'https://nber.org.evil.example/papers/w35720',
    'https://evil.example/papers/w35720',
    'https://www.nber.org/papers/w35720.pdf',
    'https://www.nber.org/papers/not-a-working-paper',
    'https://www.nber.org/other/w35720',
  ])('does not promote a non-approved NBER link into primary evidence: %s', link => {
    const html = google
      .replace(
        'https://arxiv.org/abs/2609.20738v2?utm_source=test#paper',
        link,
      )
      .replace('>Tech report</a>', '>Paper</a>')
    expect(extract(googleUrl, html).primaryEvidenceUrls).toEqual([])
  })

  it('does not promote a secondary NBER citation, nor a MIT NBER link', () => {
    const html = google
      .replace(
        'https://arxiv.org/abs/2609.20738v2?utm_source=test#paper',
        'https://www.nber.org/papers/w35720',
      )
      .replace('>Tech report</a>', '>Earlier literature</a>')
    expect(extract(googleUrl, html).primaryEvidenceUrls).toEqual([])
    const mitNber = mit.replace(
      'https://arxiv.org/abs/2608.28534',
      'https://www.nber.org/papers/w35720',
    )
    expect(extract(mitUrl, mitNber).primaryEvidenceUrls).toEqual([])
  })

  it('fails closed on two different labelled primary research links', () => {
    const mixed = google.replace(
      '</div>\n<div class="blog-detail-wrapper">',
      '<a href="https://www.nber.org/papers/w35720">Paper</a></div>\n<div class="blog-detail-wrapper">',
    )
    expect(() => extract(googleUrl, mixed))
      .toThrow('multiple distinct primary research evidence links')
  })

  it('isolates MIT body and preserves funding provenance and meta lead origin', () => {
    const article = extract(mitUrl, mit)
    expect(article.bodyParagraphs).toEqual(['A prototype edits 3D models.', 'Limitations remain.'])
    expect(article.provenanceParagraphs).toEqual(['The researchers’ work was supported, in part, by a grant.'])
    expect(article.lead).toBe('A model-editing research tool.')
    expect(article.leadKind).toBe('meta-description')
    expect(article.primaryEvidenceUrls).toEqual(['https://arxiv.org/abs/2608.28534'])
  })
  it('extracts a single MIT Paper title link to a canonical DOI', () => {
    const articleHtml = mit
      .replace('https://arxiv.org/abs/2608.28534',
        'https://doi.org/10.1109/TRO.2026.3738474?utm_source=mit#paper')
      .replace('>paper</a>', '>SANDO: Safe Autonomous Trajectory Planning</a>')
    const article = extract(mitUrl, articleHtml)
    expect(article.primaryEvidenceUrls).toEqual([
      'https://doi.org/10.1109/tro.2026.3738474',
    ])
    expect(normalizeFlashHtmlArticleCandidate(source(mitUrl), article).primaryEvidenceUrls)
      .toEqual(article.primaryEvidenceUrls)
  })

  it('extracts the real MIT SANDO primary IEEE Paper link as a publisher document URL', () => {
    const articleHtml = mit
      .replace('https://arxiv.org/abs/2608.28534',
        'https://ieeexplore.ieee.org/document/11714300?utm_source=mit#paper')
      .replace('>paper</a>', '>SANDO: Safe Autonomous Trajectory Planning for Dynamic Unknown Environments</a>')
    const article = extract(mitUrl, articleHtml)
    expect(article.primaryEvidenceUrls).toEqual([
      'https://ieeexplore.ieee.org/document/11714300',
    ])
    expect(normalizeFlashHtmlArticleCandidate(source(mitUrl), article).primaryEvidenceUrls)
      .toEqual(article.primaryEvidenceUrls)
  })

  it.each([
    'http://ieeexplore.ieee.org/document/11714300',
    'https://user:pass@ieeexplore.ieee.org/document/11714300',
    'https://ieeexplore.ieee.org:8443/document/11714300',
    'https://ieeexplore.ieee.org.evil.example/document/11714300',
    'https://ieee.org/document/11714300',
    'https://ieeexplore.ieee.org/document/not-a-number',
    'https://ieeexplore.ieee.org/document/00000000',
    'https://ieeexplore.ieee.org/document/11714300/pdf',
  ])('rejects unsafe or malformed IEEE primary links: %s', link => {
    const html = mit
      .replace('https://arxiv.org/abs/2608.28534', link)
      .replace('>paper</a>', '>SANDO: Safe Autonomous Trajectory Planning</a>')
    expect(extract(mitUrl, html).primaryEvidenceUrls).toEqual([])
  })

  it('does not promote secondary IEEE citations or unlabelled paper references', () => {
    const html = mit.replace(
      'Paper: <a href="https://arxiv.org/abs/2608.28534">paper</a>',
      'Earlier work: <a href="https://ieeexplore.ieee.org/document/11714300">SANDO</a>',
    )
    expect(extract(mitUrl, html).primaryEvidenceUrls).toEqual([])
  })

  it('rejects two distinct MIT primary publisher papers as ambiguous', () => {
    const html = mit.replace(
      '</article></main>',
      '<p>Paper: <a href="https://ieeexplore.ieee.org/document/11714300">SANDO</a></p></article></main>',
    )
    expect(() => extract(mitUrl, html))
      .toThrow('multiple distinct primary research evidence links')
  })

  it('does not accept IEEE primary links on Google Research in place of NBER/arXiv', () => {
    const html = google.replace(
      'https://arxiv.org/abs/2609.20738v2?utm_source=test#paper',
      'https://ieeexplore.ieee.org/document/11714300',
    )
    expect(extract(googleUrl, html).primaryEvidenceUrls).toEqual([])
  })

  it('does not promote a DOI in MIT background text without the Paper label', () => {
    const articleHtml = mit
      .replace('Paper: <a href="https://arxiv.org/abs/2608.28534">paper</a>',
        'Background: <a href="https://doi.org/10.1109/TRO.2026.3738474">earlier work</a>')
    expect(extract(mitUrl, articleHtml).primaryEvidenceUrls).toEqual([])
  })

  it.each([
    'http://doi.org/10.1109/TRO.2026.3738474',
    'https://user:pass@doi.org/10.1109/TRO.2026.3738474',
    'https://doi.org:8443/10.1109/TRO.2026.3738474',
    'https://doi.org.evil.example/10.1109/TRO.2026.3738474',
    'https://example.org/10.1109/TRO.2026.3738474',
    'https://doi.org/not-a-doi',
    'https://ieeexplore.ieee.org/document/not-a-number',
  ])('ignores an unverified MIT primary DOI link: %s', link => {
    const html = mit
      .replace('https://arxiv.org/abs/2608.28534', link)
      .replace('>paper</a>', '>SANDO: Safe Autonomous Trajectory Planning</a>')
    expect(extract(mitUrl, html).primaryEvidenceUrls).toEqual([])
  })

  it('rejects ambiguous primary MIT links and keeps the Google DOI allowlist unchanged', () => {
    const html = mit.replace(
      '</article></main>',
      '<p>Paper: <a href="https://doi.org/10.1109/TRO.2026.3738474">SANDO</a></p></article></main>',
    )
    expect(() => extract(mitUrl, html))
      .toThrow('multiple distinct primary research evidence links')

    const googleDoi = google.replace(
      'https://arxiv.org/abs/2609.20738v2?utm_source=test#paper',
      'https://doi.org/10.1109/TRO.2026.3738474',
    )
    expect(extract(googleUrl, googleDoi).primaryEvidenceUrls).toEqual([])
  })

  it.each([[googleUrl, google, '2026-09-17'], [mitUrl, mit, '2026-10-01']])(
    'normalizes %s without changing source text or permissions', (url, html, date) => {
      const article = extract(`${url}?utm_source=test#body`, html)
      const candidate = normalizeFlashHtmlArticleCandidate(source(url), article)
      expect(candidate.canonicalUrl).toBe(url)
      expect(candidate.sourcePublicationDate).toBe(date)
      expect(candidate.sourcePublicationDateRaw).toBe(article.publicationDate)
      expect(candidate.bodyParagraphs).toEqual(article.bodyParagraphs)
      expect(candidate.provenanceParagraphs).toEqual(article.provenanceParagraphs)
      expect(candidate.primaryEvidenceUrls).toEqual(article.primaryEvidenceUrls)
      expect(candidate.allowAutoPublish).toBe(false)
      expect(candidate.language).toBe('en')
    },
  )
  it.each([
    ['https://research.google/', 'https://research.google.evil.example/blog/story/'],
    ['https://research.google/', 'https://news.mit.edu/2026/story-1001'],
    ['https://research.google/', 'http://research.google/blog/story/'],
    ['https://research.google/', 'https://user:pass@research.google/blog/story/'],
    ['https://research.google/', 'https://research.google:444/blog/story/'],
    ['https://research.google/', 'https://research.google/blog/'],
    ['https://research.google/', 'https://research.google/blog/rss/'],
    ['https://research.google/', 'https://research.google/blog/rss'],
    ['https://research.google/', 'https://research.google/blog/tag/education/'],
    ['https://news.mit.edu/', 'https://news.mit.edu/topic/artificial-intelligence'],
    ['https://news.mit.edu/', 'https://news.mit.edu/rss/topic/artificial-intelligence2'],
  ])('rejects unsupported URL %s -> %s', (base, url) => {
    expect(() => extractFlashHtmlArticle(base, url, google)).toThrow()
  })
  it('enforces registered host in downstream normalization too', () => {
    const article = extract(googleUrl, google)
    expect(() => normalizeFlashHtmlArticleCandidate(source(googleUrl), { ...article, finalUrl: mitUrl })).toThrow()
  })
  it.each([
    ['missing title', google.replace('<h1>Learning &amp; practice</h1>', '')],
    ['missing date', google.replace('September 17, 2026', 'Date unavailable')],
    ['invalid date', google.replace('September 17, 2026', 'February 30, 2026')],
    ['unknown month', google.replace('September 17, 2026', 'Sept 17, 2026')],
    ['ambiguous date', google.replace('<p>Authors</p>', '<p>October 1, 2026</p>')],
    ['changed layout', google.replace('blog-detail-wrapper', 'new-layout')],
    ['missing lead', google.replace('blog-summary__summary', 'new-summary')],
    ['wrong language', google.replace('lang="en"', 'lang="ro"')],
    ['missing language', google.replace('lang="en"', '')],
    ['empty body', google.replaceAll('rich-text', 'other-container')],
  ])('fails closed on %s', (_, html) => {
    expect(() => extract(googleUrl, html)).toThrow()
  })
  it('fails closed when a source exposes multiple distinct primary arXiv evidence links', () => {
    const ambiguousGoogle = google.replace(
      '</div>\n<div class="blog-detail-wrapper">',
      '<a href="https://arxiv.org/abs/2609.99999">Tech report</a></div>\n<div class="blog-detail-wrapper">',
    )
    expect(() => extract(googleUrl, ambiguousGoogle)).toThrow('multiple distinct primary research evidence links')
  })
  it('rejects invalid calendar dates if normalization is called directly', () => {
    const article = extract(mitUrl, mit)
    expect(() => normalizeFlashHtmlArticleCandidate(source(mitUrl), { ...article, publicationDate: 'February 29, 2025' })).toThrow()
    expect(normalizeFlashHtmlArticleCandidate(source(mitUrl), { ...article, publicationDate: 'February 29, 2024' }).sourcePublicationDate).toBe('2024-02-29')
  })
  it.each([
    mit.replace('name="description"', 'name="other"'),
    mit.replace('October 1, 2026', 'Unknown date'),
    mit.replace('news-article--content--body--inner', 'new-layout'),
    mit.replace('<h1>A 3D tool</h1>', '<h1>One</h1><h1>Two</h1>'),
  ])('rejects missing or ambiguous MIT metadata/body', html => {
    expect(() => extract(mitUrl, html)).toThrow()
  })
  it('rejects an adapter marker inconsistent with the source', () => {
    const article = extract(googleUrl, google)
    expect(() => normalizeFlashHtmlArticleCandidate(source(googleUrl), { ...article, sourceAdapter: 'mit-news' })).toThrow()
  })
  it('accepts the same normalized www host and strips fragments', () => {
    const article = extractFlashHtmlArticle('https://www.research.google/', `${googleUrl}#body`, google)
    expect(article.finalUrl).toBe(googleUrl)
  })
})

describe('FDA safety communication extraction', () => {
  const source = 'https://www.fda.gov'
  const url = source + '/medical-devices/safety-communications/example-alert'
  const html = `<html lang="en"><head><link rel="canonical" href="${url}"></head><body>
    <h1 class="content-title">Example device alert</h1><aside><p>Navigation</p></aside>
    <div role="main"><p>Update: revised device notice.</p><p>Date Issued: April 28, 2026</p>
    <p>Original alert summary.</p><h2>Recommendations for Patients</h2>
    <ul><li>Check the model number.</li></ul></div></body></html>`

  it('keeps corrections and patient instructions while extracting the original issue date', () => {
    expect(extractFlashHtmlArticle(source, url, html)).toMatchObject({
      finalUrl: url,
      publicationDate: 'April 28, 2026',
      lead: 'Original alert summary.',
      sourceAdapter: 'fda-safety',
      bodyParagraphs: ['Update: revised device notice.', 'Original alert summary.',
        'Recommendations for Patients', 'Check the model number.'],
    })
  })

  it('rejects mismatched canonicals, unsupported paths and missing issue dates', () => {
    expect(() => extractFlashHtmlArticle(source, url, html.replace(url, 'https://example.com/')))
      .toThrow(/canonical/)
    expect(() => extractFlashHtmlArticle(source, source + '/about-fda/example-alert', html))
      .toThrow(/Unsupported FDA/)
    expect(() => extractFlashHtmlArticle(source, url, html.replace('Date Issued:', 'Updated:')))
      .toThrow(/issue date/)
  })
})

describe('FDA device recall extraction', () => {
  const source = 'https://www.fda.gov'
  const url = source + '/medical-devices/medical-device-recalls-and-early-alerts/example-recall'
  const attachment = '/media/123/download?attachment'
  const html = `<html><head><link rel="canonical" href="${url}">
    <meta property="article:published_time" content="Thu, 07/02/2026 - 13:19">
    </head><body><h1 class="content-title">Example recall</h1><div role="main">
    <h2>Affected Product</h2><p>Example device.</p><ul><li><a href="${attachment}">Full List of Affected Product</a></li></ul>
    <h2>What to Do</h2><ul><li>Check the lot number.</li></ul>
    <h2>Reason for Recall</h2><p>Example fault.</p>
    <h2>Device Use</h2><p>Out of scope.</p></div></body></html>`

  it('keeps the three sections and the official attachment through normalization', () => {
    const article = extractFlashHtmlArticle(source, url, html)
    expect(article.bodyParagraphs).toEqual([
      'Affected Product', 'Example device.', 'Full List of Affected Product',
      'What to Do', 'Check the lot number.', 'Reason for Recall', 'Example fault.',
    ])
    expect(normalizeFlashHtmlArticleCandidate({ registeredSourceUrl: source } as FlashHtmlListingSource, article))
      .toMatchObject({ sourcePublicationDate: '2026-07-02', primaryEvidenceUrls: [source + attachment] })
  })

  it('accepts the FDA replacement-list label under Affected Product', () => {
    const tandem = html.replace('Full List of Affected Product', 'List of Affected Product Subject to Replacement')
    expect(extractFlashHtmlArticle(source, url, tandem).primaryEvidenceUrls).toEqual([source + attachment])
    expect(() => extractFlashHtmlArticle(source, url, tandem.replace(attachment, 'https://example.org' + attachment)))
      .toThrow(/official FDA download/)
  })

  it('rejects unrecognized or ambiguous attachment labels as unsupported layouts', () => {
    expect(() => extractFlashHtmlArticle(source, url, html.replace('Full List of Affected Product', 'Other file')))
      .toThrow('FLASH_FDA_RECALL_LAYOUT_UNSUPPORTED: affected product list link')
    const duplicate = html.replace('</li></ul>', `</li><li><a href="${attachment}">List of Affected Product Subject to Replacement</a></li></ul>`)
    expect(() => extractFlashHtmlArticle(source, url, duplicate))
      .toThrow('FLASH_FDA_RECALL_LAYOUT_UNSUPPORTED: affected product list link')
  })

  it('rejects missing sections, invalid dates and off-site attachments', () => {
    expect(() => extractFlashHtmlArticle(source, url, html.replace('What to Do', 'Device instructions')))
      .toThrow(/What to Do/)
    expect(() => extractFlashHtmlArticle(source, url, html.replace('07/02/2026', '02/30/2026')))
      .toThrow(/publication date is invalid/)
    expect(() => extractFlashHtmlArticle(source, url, html.replace(attachment, 'https://example.org' + attachment)))
      .toThrow(/official FDA download/)
  })
})
