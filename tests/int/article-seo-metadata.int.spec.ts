import { beforeEach, describe, expect, it, vi } from 'vitest'

import { generateMetadata } from '@/app/(frontend)/[lang]/articol/[slug]/page'
import { getArticol } from '@/lib/payload'

vi.mock('@/components/ArticleView', () => ({ default: () => null }))
vi.mock('@/lib/payload', () => ({ getArticol: vi.fn(), getCachedSiteSettings: vi.fn() }))

describe('article language alternates', () => {
  beforeEach(() => vi.clearAllMocks())

  const slugByLanguage = { ro: 'articol-romana', en: 'article-english' }

  function metadataFor(lang: 'ro' | 'en', alternate: unknown) {
    vi.mocked(getArticol).mockResolvedValue({
      titlu: 'Title',
      slug: slugByLanguage[lang],
      limba: lang,
      versiuneAlternativa: alternate,
    } as Awaited<ReturnType<typeof getArticol>>)

    return generateMetadata({ params: Promise.resolve({ lang, slug: slugByLanguage[lang] }) })
  }

  it.each([
    ['ro', 'en'],
    ['en', 'ro'],
  ] as const)('includes both the %s URL and the published %s URL', async (lang, alternateLang) => {
    const result = await metadataFor(lang, {
      _status: 'published', slug: slugByLanguage[alternateLang], limba: alternateLang,
    })

    expect(result.alternates).toEqual({
      canonical: `/${lang}/articol/${slugByLanguage[lang]}`,
      languages: { ro: '/ro/articol/articol-romana', en: '/en/articol/article-english' },
    })
  })

  it.each([
    null,
    { _status: 'draft', slug: 'draft-translation', limba: 'en' },
    { _status: 'published', slug: 'same-language', limba: 'ro' },
  ])('keeps only the canonical for an unavailable translation (%j)', async alternate => {
    const result = await metadataFor('ro', alternate)

    expect(result.alternates).toEqual({ canonical: '/ro/articol/articol-romana' })
  })
})
