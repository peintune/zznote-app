/**
 * `.docx` 的包结构样板（EXP-02）。
 *
 * 从 `docx.ts` 拆出来：那部分是「把 mdast 渲染成 WordprocessingML」的业务，
 * 这部分是 OOXML 容器必须的五个文件（内容类型、两层关系、文档、样式）。
 * 两者关注点不同，混在一起会同时顶到行数上限的边。
 *
 * 这些字符串几乎没有分支逻辑，改动它们等于改文件格式，因此不适合做细粒度单测；
 * 正确性由「Word 能打开导出件」与 `docx.test.ts` 的结构断言共同保证。
 */

/** `[Content_Types].xml`：图片扩展名要单独登记。 */
export function contentTypes(mediaPaths: readonly string[]): string {
  const extensions = [...new Set(mediaPaths.map((item) => item.split('.').pop() ?? 'png'))];
  const defaults = extensions
    .map(
      (ext) => `<Default Extension="${ext}" ContentType="image/${ext === 'jpg' ? 'jpeg' : ext}"/>`,
    )
    .join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>${defaults}
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;
}

/** 根关系。 */
export function rootRels(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;
}

/** 文档关系：样式 + 图片。 */
export function documentRels(images: { id: string; target: string }[]): string {
  const styles = `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`;
  const media = images
    .map(
      (item) =>
        `<Relationship Id="${item.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${item.target}"/>`,
    )
    .join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${styles}${media}</Relationships>`;
}

/** 最小样式表：只定义代码块用的等宽样式，标题走 Word 内置。 */
export function stylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft YaHei"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:styleId="CodeBlock"><w:name w:val="Code Block"/><w:pPr><w:shd w:val="clear" w:fill="F5F5F5"/><w:spacing w:before="0" w:after="0"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="18"/></w:rPr></w:style>
</w:styles>`;
}
