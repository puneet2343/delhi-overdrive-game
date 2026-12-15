import { AUTHOR_LD, GAME_LD, JsonLd, NAME, SITE, SITE_LD } from '../site';

export function Play({ children = 'Play free now' }: { children?: React.ReactNode }) {
  return <p className="si-play"><a className="btn primary" href="/">{children}</a></p>;
}

/** 16:9 pictures only (the size below just reserves the space) */
export function Shot({ src, alt, caption, first }: { src: string; alt: string; caption: string; first?: boolean }) {
  return (
    <figure>
      <img src={src} alt={alt} width={1920} height={1080} loading={first ? 'eager' : 'lazy'} fetchPriority={first ? 'high' : undefined} />
      <figcaption>{caption}</figcaption>
    </figure>
  );
}

export interface QA { q: string; a: string }
export function Faq({ items, title }: { items: QA[]; title: string }) {
  return (
    <section>
      <h2>{title}</h2>
      {items.map((i) => <div key={i.q}><h3>{i.q}</h3><p>{i.a}</p></div>)}
    </section>
  );
}

/** Breadcrumb + what the page is about. Pass `faq` only when the same questions are visible on the page. */
export function PageLd({ path, title, lang = 'en', faq }: { path: string; title: string; lang?: string; faq?: QA[] }) {
  const url = `${SITE}${path}`;
  return (
    <JsonLd data={{
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebPage', '@id': url, url, name: title, inLanguage: lang, about: { '@id': `${SITE}/#game` }, isPartOf: { '@id': `${SITE}/#site` } },
        { '@type': 'BreadcrumbList', itemListElement: [
          { '@type': 'ListItem', position: 1, name: NAME, item: `${SITE}/` },
          { '@type': 'ListItem', position: 2, name: title, item: url },
        ] },
        SITE_LD, AUTHOR_LD, GAME_LD,
        ...(faq ? [{ '@type': 'FAQPage', '@id': `${url}#faq`, inLanguage: lang,
          mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) }] : []),
      ],
    }} />
  );
}
