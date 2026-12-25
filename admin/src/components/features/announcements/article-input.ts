import type { ArticleInput, NewsArticle } from '../../../facades/announcements/hooks'

export const EMPTY_ARTICLE: ArticleInput = {
  title: '', body: '', imageUrl: null, youtubeUrl: null, published: false,
}

export const inputOf = (article: NewsArticle): ArticleInput => ({
  title: article.title,
  body: article.body,
  imageUrl: article.imageUrl,
  youtubeUrl: article.youtubeUrl,
  published: article.publishedAt !== null,
})

/**
 * An uploaded picture is an API address that only the person's own sign-in may read, so it is fetched
 * rather than handed to an `<img>`. Null for a picture hosted elsewhere, and for none.
 */
export const newsImagePath = (article: Pick<NewsArticle, 'imageUrl' | 'updatedAt'>): string | null =>
  article.imageUrl?.startsWith('/api/')
    ? `${article.imageUrl}?v=${encodeURIComponent(article.updatedAt)}` : null
