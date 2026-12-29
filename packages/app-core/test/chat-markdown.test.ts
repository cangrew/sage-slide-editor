// ChatMarkdown and ClaudeFormat (Swift: the tail of ClaudeChat.swift, tested in ClaudeChatTests).
// The inline cases here go beyond the Swift tests, which lean on AttributedString for the parsing.
import { describe, expect, it } from 'vitest';
import { blocks, run, runs } from '../src/chat-markdown.ts';
import { tokens, usd } from '../src/claude-format.ts';

describe('ChatMarkdown.blocks', () => {
  it('splits headings, paragraphs, lists, numbered items and fenced code', () => {
    const md = '# Plan\nFirst *line*\nsame para\n\n- one\n- two\n1. first\n```js\nB.in(\'#a\')\n```\nTail';
    expect(blocks(md)).toStrictEqual([
      { kind: 'heading', level: 1, text: 'Plan' }, { kind: 'paragraph', text: 'First *line*\nsame para' },
      { kind: 'bullet', text: 'one' }, { kind: 'bullet', text: 'two' },
      { kind: 'numbered', number: '1', text: 'first' }, { kind: 'code', text: "B.in('#a')" }, { kind: 'paragraph', text: 'Tail' },
    ]);
  });

  it('treats an unclosed fence (still streaming) as code', () => {
    expect(blocks('```\nstill streaming')).toStrictEqual([{ kind: 'code', text: 'still streaming' }]);
  });

  it('handles star bullets, deeper headings, and lines that only look like markers', () => {
    expect(blocks('* a\n## Two\n###No space\n2.x\n.5 not\n12. twelve')).toStrictEqual([
      { kind: 'bullet', text: 'a' }, { kind: 'heading', level: 2, text: 'Two' },
      { kind: 'paragraph', text: '###No space\n2.x\n.5 not' }, { kind: 'numbered', number: '12', text: 'twelve' },
    ]);
    expect(blocks('')).toStrictEqual([]);
    expect(blocks('#')).toStrictEqual([{ kind: 'paragraph', text: '#' }]);
  });

  it('keeps a paragraph with inline code as one block', () => {
    const p = 'Run `talkc validate --render` before you shoot, then **look** at *each* frame.';
    expect(blocks(p)).toStrictEqual([{ kind: 'paragraph', text: p }]);
  });
});

describe('ChatMarkdown.runs', () => {
  /** Regression: a reply with an inline code span drew the whole paragraph monospaced. */
  it('makes only the code span a code run', () => {
    const p = 'Run `talkc validate --render` before you shoot, then **look** at *each* frame.';
    expect(runs(p)).toStrictEqual([
      run('Run '), run('talkc validate --render', { code: true }), run(' before you shoot, then '),
      run('look', { strong: true }), run(' at '), run('each', { emphasis: true }), run(' frame.'),
    ]);
    const r = runs('The beat `results.overview` holds at `191.8` s.');
    expect(r.filter((x) => x.code).map((x) => x.text)).toStrictEqual(['results.overview', '191.8']);
    expect(r.filter((x) => !x.code).map((x) => x.text).join('')).toBe('The beat  holds at  s.');
    expect(runs('`B.set`')).toStrictEqual([run('B.set', { code: true })]);
    expect(runs('No code here.')).toStrictEqual([run('No code here.')]);
  });

  it('keeps links, strikethrough, bold code and empty input', () => {
    const link = runs('See [the plan](https://example.com/plan) or ~~not~~ **`this`**.');
    expect(link.find((x) => x.link !== undefined)).toStrictEqual(run('the plan', { link: 'https://example.com/plan' }));
    expect(link).toContainEqual(run('not', { strike: true }));
    expect(link).toContainEqual(run('this', { code: true, strong: true }));
    expect(runs('')).toStrictEqual([]);
  });

  it('nests styles and merges neighbours with the same style', () => {
    expect(runs('**bold *both* bold**')).toStrictEqual([
      run('bold ', { strong: true }), run('both', { strong: true, emphasis: true }), run(' bold', { strong: true }),
    ]);
    expect(runs('[**x** y](u)')).toStrictEqual([run('x', { strong: true, link: 'u' }), run(' y', { link: 'u' })]);
  });

  it('supports underscores at word boundaries and escapes', () => {
    expect(runs('an _italic_ and __strong__ word')).toStrictEqual([
      run('an '), run('italic', { emphasis: true }), run(' and '), run('strong', { strong: true }), run(' word'),
    ]);
    expect(runs('snake_case_name')).toStrictEqual([run('snake_case_name')]);
    expect(runs('\\*not\\* \\q')).toStrictEqual([run('*not* \\q')]);
  });

  it('leaves unmatched markers and malformed links literal', () => {
    expect(runs('2 * 3 and ** open')).toStrictEqual([run('2 * 3 and ** open')]);
    expect(runs('a `unclosed code')).toStrictEqual([run('a `unclosed code')]);
    expect(runs('[no link] (x) and [open](nope')).toStrictEqual([run('[no link] (x) and [open](nope')]);
    expect(runs('~~ x ~~ and ** y **')).toStrictEqual([run('~~ x ~~ and ** y **')]);
  });

  it('supports double-backtick spans holding a backtick', () => {
    expect(runs('use ``a`b`` here')).toStrictEqual([run('use '), run('a`b', { code: true }), run(' here')]);
  });

  it('does not close emphasis inside a code span', () => {
    expect(runs('*a `b*c` d*')).toStrictEqual([run('a ', { emphasis: true }), run('b*c', { emphasis: true, code: true }), run(' d', { emphasis: true })]);
  });
});

describe('ClaudeFormat', () => {
  it('formats cost and token counts', () => {
    expect(usd(0.4123)).toBe('$0.41');
    expect(usd(0.004)).toBe('<$0.01');
    expect(usd(0)).toBe('$0.00');
    expect(tokens(31877)).toBe('31.9k');
    expect(tokens(999)).toBe('999');
  });
});
