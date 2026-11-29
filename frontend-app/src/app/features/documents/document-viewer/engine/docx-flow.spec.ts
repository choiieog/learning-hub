import { parseBodyFlow } from './docx-flow';

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

const styles = `<w:styles ${NS}>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"/>
  <w:style w:type="paragraph" w:styleId="Base"><w:pPr><w:keepNext/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading"><w:basedOn w:val="Base"/></w:style>
  <w:style w:type="paragraph" w:styleId="Loose"><w:basedOn w:val="Base"/><w:pPr><w:keepNext w:val="0"/></w:pPr></w:style>
</w:styles>`;

const body = (inner: string) => `<w:document ${NS}><w:body>${inner}<w:sectPr/></w:body></w:document>`;

describe('parseBodyFlow', () => {
  it('reads keepNext inherited through basedOn and overridden by a style or by the paragraph', () => {
    const flows = parseBodyFlow(
      body(`
        <w:p><w:pPr><w:pStyle w:val="Heading"/></w:pPr></w:p>
        <w:p><w:pPr><w:pStyle w:val="Loose"/></w:pPr></w:p>
        <w:p><w:pPr><w:pStyle w:val="Heading"/><w:keepNext w:val="0"/></w:pPr></w:p>
        <w:p/>`),
      styles,
    );

    expect(flows?.map((flow) => flow.keepNext)).toEqual([true, false, false, false]);
  });

  it('reads pageBreakBefore and counts only paragraphs and tables, not sectPr', () => {
    const flows = parseBodyFlow(body('<w:p><w:pPr><w:pageBreakBefore/></w:pPr></w:p><w:p/>'), styles);

    expect(flows).toHaveLength(2);
    expect(flows?.[0].pageBreakBefore).toBe(true);
    expect(flows?.[1].pageBreakBefore).toBe(false);
  });

  it('marks a table keep-together when every row but the last keeps with the next', () => {
    const keep = '<w:tc><w:p><w:pPr><w:keepNext/></w:pPr></w:p></w:tc>';
    const plain = '<w:tc><w:p/></w:tc>';

    const together = parseBodyFlow(body(`<w:tbl><w:tr>${keep}</w:tr><w:tr>${keep}</w:tr><w:tr>${plain}</w:tr></w:tbl>`), styles);
    const gap = parseBodyFlow(body(`<w:tbl><w:tr>${keep}</w:tr><w:tr>${plain}</w:tr><w:tr>${plain}</w:tr></w:tbl>`), styles);

    expect(together?.[0]).toMatchObject({ keepTogether: true, keepNext: false });
    expect(gap?.[0].keepTogether).toBe(false);
  });

  it('returns null for broken XML', () => {
    expect(parseBodyFlow('<w:document><w:body>', null)).toBeNull();
  });
});
