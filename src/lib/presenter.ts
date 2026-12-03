import { createSharedBus } from '@tik-choco/mistseed/bus'

const bus = createSharedBus('tc-papers')
const topic = 'note-article'

export function paperSourceUrl(filename: string, text: string) {
  const header = text.split(/\[Page 2\]|\bAbstract\b/i, 1)[0]
  const arxivId = filename.match(/^(?:arXiv[-_: ]*)?(\d{4}\.\d{4,5}(?:v\d+)?)\.pdf$/i)?.[1]
    ?? header.match(/\barXiv\s*:\s*(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[a-z-]+)?\/\d{7})\b/i)?.[1]
    ?? header.match(/https?:\/\/arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[a-z-]+)?\/\d{7})\b/i)?.[1]
  if (arxivId) return 'https://arxiv.org/abs/' + arxivId

  const doi = header.match(/(?:https?:\/\/(?:dx\.)?doi\.org\/|\bdoi\s*:\s*)(10\.\d{4,9}\/[^\s<>"\[\]]+)/i)?.[1]
    ?.replace(/[.,;]+$/, '')
  if (doi) return 'https://doi.org/' + encodeURI(doi).replace(/[()#?]/g, character => '%' + character.charCodeAt(0).toString(16))
}

export function shareReviewWithPresenter(title: string, text: string, publishedAt: string, sourceUrl?: string) {
  // Presenter reads inline Markdown from the same bus used by News and Note.
  const meta = { title, text, publishedAt, format: 'markdown', ...(sourceUrl && { sourceUrl }) }
  bus.publish(topic, '', meta)
  const saved = bus.read(topic)
  return saved?.from === 'tc-papers' && Object.entries(meta).every(([key, value]) => saved.meta[key] === value)
}
