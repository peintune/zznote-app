# Third-party notices · 第三方许可声明

The ZzNote client includes code adapted from [PasteGuana](https://github.com/peintune/pasteguana), Copyright (c) 2024 PasteGuana, under the MIT License. The corresponding copyright and full permission text are included in [LICENSE](LICENSE). Source headers identify upstream files and revisions for the adapted platform, AI and release code.

知周客户端有部分平台、AI 和发布代码改编自 PasteGuana。其 MIT 版权和许可原文见 [LICENSE](LICENSE)，相关源码头部保留上游文件与版本信息。

Dependencies retain their upstream licenses. The exact dependency versions are recorded in [pnpm-lock.yaml](pnpm-lock.yaml). Run `pnpm -r licenses list --prod` to generate a production dependency license inventory for this checkout.

| Component | License and source |
| --- | --- |
| Electron and bundled Chromium code | [Electron MIT license](https://github.com/electron/electron/blob/main/LICENSE); Electron distributions carry Chromium's bundled license notices |
| PDF.js, ECharts and the PPTX renderer | [PDF.js](https://github.com/mozilla/pdf.js), [ECharts](https://github.com/apache/echarts) and [PPTX Renderer](https://github.com/aiden0z/pptx-renderer), Apache-2.0 |
| DOMPurify | [Apache-2.0 or MPL-2.0](https://github.com/cure53/DOMPurify/blob/main/LICENSE) |
| JSZip | [MIT or GPL-3.0-or-later](https://github.com/Stuk/jszip/blob/main/LICENSE.markdown) |
| `mtx-decompressor` | [MPL-2.0 and source code](https://github.com/ChristopherVR/mtx-decompressor). The exact version used by the PPTX renderer is in the lockfile |
| Other dependencies | See the licenses in the installed versions and the inventory command above |

The SAG2 paper is cited for the retrieval method. This repository's SAG2-style retrieval implementation lives in [`packages/retrieval`](packages/retrieval).
