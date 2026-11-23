import './styles/presentation.css';

const host = document.querySelector<HTMLElement>('#slides');
let received = false;
let count = 0;
let goToSlide: ((index: number) => void) | undefined;

function notify(type: 'ready' | 'failed' | 'position', index = 0) {
  window.parent.postMessage({ type: `zznote-presentation-${type}`, index, count }, '*');
}

async function openSlides(container: HTMLElement, data: { format: string; bytes: ArrayBuffer }) {
  if (data.format === 'pptx') {
    const { PptxViewer, RECOMMENDED_ZIP_LIMITS } = await import('@aiden0z/pptx-renderer');
    const viewer = await PptxViewer.open(data.bytes, container, {
      renderMode: 'list',
      scrollContainer: container,
      zipLimits: { ...RECOMMENDED_ZIP_LIMITS, maxEntryUncompressedBytes: 64 * 1024 * 1024 },
      lazySlides: true,
      lazyMedia: true,
      externalMedia: 'block',
      listOptions: { windowed: true, initialSlides: 4, batchSize: 4 },
      onSlideChange: (index) => count && notify('position', index),
    });
    if (!viewer.slideCount) {
      viewer.destroy();
      throw new Error();
    }
    window.addEventListener('pagehide', () => viewer.destroy(), { once: true });
    count = viewer.slideCount;
    goToSlide = (index) => {
      void viewer.goToSlide(index, { behavior: 'instant', block: 'center' });
    };
    return;
  }

  if (data.format !== 'html') throw new Error();
  const { renderLegacyPresentation } = await import('./legacy-presentation');
  const slides = renderLegacyPresentation(container, data.bytes);
  count = slides.length;
  const indices = new Map<Element, number>(slides.map((slide, index) => [slide, index]));
  const positions = slides.map(() => 0);
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const index = indices.get(entry.target);
        if (index !== undefined) positions[index] = entry.intersectionRatio;
      }
      const best = positions.reduce(
        (index, ratio, next) => (ratio > (positions[index] ?? 0) ? next : index),
        0,
      );
      if (positions[best]) notify('position', best);
    },
    { root: container, threshold: [0, 0.25, 0.5, 0.75, 1] },
  );
  slides.forEach((slide) => observer.observe(slide));
  window.addEventListener('pagehide', () => observer.disconnect(), { once: true });
  goToSlide = (index) => slides[index]?.scrollIntoView({ behavior: 'instant', block: 'center' });
}

window.addEventListener('message', async (event) => {
  if (!host || event.source !== window.parent) return;
  const data = event.data;
  if (data?.type === 'zznote-presentation-go') {
    if (Number.isSafeInteger(data.index) && data.index >= 0 && data.index < count) {
      goToSlide?.(data.index);
      notify('position', data.index);
    }
    return;
  }
  if (received || data?.type !== 'zznote-presentation-open' || !(data.bytes instanceof ArrayBuffer))
    return;
  received = true;
  try {
    await openSlides(host, data);
    notify('position');
  } catch {
    notify('failed');
  }
});
document.addEventListener(
  'click',
  (event) => {
    if (event.target instanceof Element && event.target.closest('a')) event.preventDefault();
  },
  { capture: true },
);
notify('ready');
