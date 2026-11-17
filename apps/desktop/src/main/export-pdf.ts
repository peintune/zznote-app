/**
 * PDF 导出（EXP-01）。
 *
 * 方案：把导出的 HTML 载入一个**隐藏 BrowserWindow**，等渲染完成后调 `webContents.printToPDF`。
 *
 * 为什么不用 html2canvas + jsPDF（旧版做法）：
 * - 那样导出的是**图片**，文字不可选、不可搜、打印发虚，文件也大好几倍；
 * - `printToPDF` 是 Chromium 的原生排版，文字保留为矢量与文本节点。
 *
 * 安全要点：这个窗口**不加载 preload、不开 nodeIntegration、不开 webSecurity 例外**，
 * 内容用 `data:` 而非本地文件，避免它拿到任何应用能力。
 */

import { BrowserWindow } from 'electron';

/** PDF 页面选项。 */
export interface PdfOptions {
  /** 页面尺寸，默认 A4。 */
  pageSize?: 'A4' | 'Letter' | 'A3';
  /** 页边距（英寸），默认 0.6。 */
  margin?: number;
  /** 是否打印背景色（表格斑马纹之类需要）。 */
  printBackground?: boolean;
  /** 页眉页脚（页码）。 */
  displayHeaderFooter?: boolean;
}

/**
 * 把 HTML 渲染成 PDF。
 *
 * 用 `loadURL('data:text/html;charset=utf-8,...')` 而不是 `loadFile`：
 * 后者需要一个真实文件（我们不想为了一次导出往磁盘写临时文件）。
 * data URL 有长度上限（约 2MB 在某些 Chromium 版本），因此大文档会失败——
 * 那时回退到临时文件，见 ADR 0024 的遗留。
 */
export async function htmlToPdf(html: string, options: PdfOptions = {}): Promise<Uint8Array> {
  const {
    pageSize = 'A4',
    margin = 0.6,
    printBackground = true,
    displayHeaderFooter = true,
  } = options;

  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      // 全部关掉：这个窗口只需排版，不需要任何能力。
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      // 不加载 preload。
    },
  });

  try {
    const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
    await window.loadURL(dataUrl);
    // `did-finish-load` 只保证 DOM 好了；字体与图片解码还需要一点时间。
    // 用 `executeJavaScript` 等 `document.fonts.ready` 是更可靠的信号。
    await window.webContents.executeJavaScript('document.fonts.ready.then(() => true)');

    const buffer = await window.webContents.printToPDF({
      pageSize,
      printBackground,
      displayHeaderFooter,
      margins: { top: margin, bottom: margin, left: margin, right: margin },
      headerTemplate: '<div></div>',
      footerTemplate:
        '<div style="width:100%;font-size:8px;color:#8c959f;text-align:center;">' +
        '<span class="pageNumber"></span> / <span class="totalPages"></span></div>',
    });

    return new Uint8Array(buffer);
  } finally {
    // 无论成败都要销毁：隐藏窗口不销毁会一直占内存，且 `app.quit` 时会被它拖住。
    if (!window.isDestroyed()) window.destroy();
  }
}
