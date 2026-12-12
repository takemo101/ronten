// @vitest-environment jsdom
// AI が書く文の Markdown：書き方ごとに要素になる。HTML・危ないリンク・画像は文字のまま（読み込まない・動かさない）。
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { plainOf } from '../../src/shared/markdown';
import { RichText } from '../../src/web/features/RichText';

const md = (text: string) => render(<RichText text={text} />).container;

describe('RichText', () => {
  it('見出し・段落・改行・強調・取り消し・コード・引用・区切り線', () => {
    const el = md(
      '# 大きい見出し\n\n本文の 1 行目\n2 行目に **太字** と *斜体* と ~~消した~~ と `値`\n\n```\nconst a = 1;\n```\n\n> 引用の文\n\n---',
    );
    expect(el.querySelector('h4')).toHaveTextContent('大きい見出し');
    expect(el.querySelector('p br')).not.toBeNull();
    expect(el.querySelector('strong')).toHaveTextContent('太字');
    expect(el.querySelector('em')).toHaveTextContent('斜体');
    expect(el.querySelector('del')).toHaveTextContent('消した');
    expect(el.querySelector('p code')).toHaveTextContent('値');
    expect(el.querySelector('pre.md-code code')).toHaveTextContent('const a = 1;');
    expect(el.querySelector('blockquote')).toHaveTextContent('引用の文');
    expect(el.querySelector('hr')).not.toBeNull();
  });

  it('箇条書き（入れ子・番号・チェックは見るだけ）と表', () => {
    const el = md(
      '- 上\n  - 下\n\n3. 三\n4. 四\n\n- [x] 済んだ\n- [ ] まだ\n\n| 項目 | 金額 |\n|:--|--:|\n| 交通費 | 500 |',
    );
    expect(el.querySelector('ul ul li')).toHaveTextContent('下');
    expect(el.querySelector('ol')).toHaveAttribute('start', '3');
    const checks = el.querySelectorAll('input[type="checkbox"]');
    expect(checks).toHaveLength(2);
    expect(checks[0]).toBeChecked();
    expect(checks[0]).toBeDisabled();
    expect(checks[1]).not.toBeChecked();
    expect(el.querySelector('table th')).toHaveTextContent('項目');
    expect(el.querySelector('table td:last-child')).toHaveStyle({ textAlign: 'right' });
  });

  it('注意書き（> [!NOTE] など）は見出しつきの枠', () => {
    const el = md('> [!WARNING]\n> 期限に注意する');
    const alert = el.querySelector('.md-alert');
    expect(alert).toHaveAttribute('data-alert', 'warning');
    expect(alert).toHaveTextContent('期限に注意する');
  });

  it('リンクは http・https だけ別タブで。javascript: は文字のまま', () => {
    const el = md('[資料](https://example.com/a) と [悪い](javascript:alert(1))');
    const links = el.querySelectorAll('a');
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', 'https://example.com/a');
    expect(links[0]).toHaveAttribute('target', '_blank');
    expect(links[0]).toHaveAttribute('rel', 'noopener noreferrer');
    expect(el).toHaveTextContent('[悪い](javascript:alert(1))');
  });

  it('HTML は文字のまま・画像は読み込まない（説明と URL を文字で）', () => {
    const el = md(
      '<script>alert(1)</script>\n\n文 <img src=x onerror="alert(1)"> の中\n\n![図の説明](https://example.com/z.png)',
    );
    expect(el.querySelector('script')).toBeNull();
    expect(el.querySelector('img')).toBeNull();
    expect(el).toHaveTextContent('<script>alert(1)</script>');
    expect(el).toHaveTextContent('<img src=x onerror="alert(1)">');
    expect(el.querySelector('.md-img')).toHaveTextContent('図の説明（https://example.com/z.png）');
  });

  it('1 行の要約は記号を外した平文', () => {
    expect(plainOf('## 結論\n\n- **電子**で保存する')).not.toMatch(/[#*]/);
  });

  it('1 行の要約：数式は TeX の文字、脚注は参照も定義も消す（画面と同じ字句の規則）', () => {
    expect(plainOf('延滞料は $r \\times d$ 円[^1]。\n\n$$\nx^2\n$$\n\n[^1]: 上限は 1,000 円\n    続きの行')).toBe(
      '延滞料は r \\times d 円。 x^2',
    );
    // 段落のすぐあとの別行の数式も、画面と同じく数式
    expect(plainOf('式：\n$$\na+b\n$$')).toBe('式： a+b');
    // 数式でないもの・定義の無い参照は、書いた文字のまま
    expect(plainOf('$5 と $10、無い[^x]')).toBe('$5 と $10、無い[^x]');
  });
});
