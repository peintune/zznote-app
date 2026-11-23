import DOMPurify from 'dompurify';

function quickLookPixels(css: string): string {
  // Quick Look emits unitless lengths for its standalone preview.
  return css.replace(
    /(^|[;{])\s*((?:width|height|top|left|bottom|right|font-size|(?:padding|margin)(?:-(?:top|left|bottom|right))?)\s*:\s*-?\d+(?:\.\d+)?)(?=\s*(?:[;}]|$))/gi,
    '$1$2px',
  );
}

export function renderLegacyPresentation(host: HTMLElement, bytes: ArrayBuffer) {
  const cleaned = DOMPurify.sanitize(new TextDecoder().decode(bytes), {
    ALLOWED_TAGS: [
      'html',
      'head',
      'body',
      'style',
      'div',
      'span',
      'p',
      'br',
      'strong',
      'em',
      'ul',
      'ol',
      'li',
      'table',
      'thead',
      'tbody',
      'tr',
      'td',
      'th',
      'img',
    ],
    ALLOWED_ATTR: ['style', 'class', 'rowspan', 'colspan', 'src', 'alt', 'width', 'height'],
    ALLOWED_URI_REGEXP: /^data:image\/(?:png|jpeg|gif);base64,/i,
    WHOLE_DOCUMENT: true,
    RETURN_DOM: true,
  });
  if (!(cleaned instanceof HTMLElement)) throw new Error();
  const slides = [...cleaned.querySelectorAll<HTMLElement>('div.slide')];
  if (!slides.length) throw new Error();
  const styles = [...cleaned.querySelectorAll('style')];
  for (const style of styles) style.textContent = quickLookPixels(style.textContent ?? '');
  for (const element of cleaned.querySelectorAll('[style]')) {
    element.setAttribute('style', quickLookPixels(element.getAttribute('style') ?? ''));
  }
  const sheet = document.createElement('div');
  sheet.className = 'legacy-slides';
  const layout = document.createElement('style');
  layout.textContent = ':host { display: block; width: max-content; margin-inline: auto; }';
  sheet.attachShadow({ mode: 'open' }).append(...styles, layout, ...slides);
  host.append(sheet);
  return slides;
}
