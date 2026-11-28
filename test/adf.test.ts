import { describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { adfToMarkdown, markdownToAdf } from '../src/jira/adf.ts';
import type { AdfDocument, AdfNode } from '../src/jira/types.ts';

function firstParagraph(doc: AdfDocument): AdfNode[] {
  const paragraph = doc.content[0];
  expect(paragraph?.type).toBe('paragraph');
  return paragraph?.content ?? [];
}

describe('markdownToAdf mentions', () => {
  it('converts @[accountId] into a mention node', () => {
    const doc = markdownToAdf('hey @[712020:abc-def] there');
    const nodes = firstParagraph(doc);

    expect(nodes).toEqual([
      { type: 'text', text: 'hey ' },
      { type: 'mention', attrs: { id: '712020:abc-def', text: '@712020:abc-def' } },
      { type: 'text', text: ' there' },
    ]);
  });

  it('converts @[Display Name|accountId] into a mention with a friendly label', () => {
    const doc = markdownToAdf('ping @[Ben Sandique|712020:abc-def] please');
    const nodes = firstParagraph(doc);

    expect(nodes).toEqual([
      { type: 'text', text: 'ping ' },
      { type: 'mention', attrs: { id: '712020:abc-def', text: '@Ben Sandique' } },
      { type: 'text', text: ' please' },
    ]);
  });

  it('leaves plain @username text untouched', () => {
    const doc = markdownToAdf('mention @notmatched here');
    const nodes = firstParagraph(doc);

    expect(nodes).toEqual([{ type: 'text', text: 'mention @notmatched here' }]);
  });

  it('handles multiple mentions alongside other inline markdown', () => {
    const doc = markdownToAdf('**bold** @[a:1] and @[Jane|b:2]');
    const nodes = firstParagraph(doc);

    expect(nodes).toEqual([
      { type: 'text', text: 'bold', marks: [{ type: 'strong' }] },
      { type: 'text', text: ' ' },
      { type: 'mention', attrs: { id: 'a:1', text: '@a:1' } },
      { type: 'text', text: ' and ' },
      { type: 'mention', attrs: { id: 'b:2', text: '@Jane' } },
    ]);
  });
});

describe('adfToMarkdown mentions', () => {
  it('renders a mention with id and display text as @[Name|id]', () => {
    const doc: AdfDocument = {
      version: 1,
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'mention', attrs: { id: 'b:2', text: '@Jane' } }],
        },
      ],
    };

    expect(adfToMarkdown(doc)).toBe('@[Jane|b:2]');
  });

  it('falls back to @displayName when the mention has no id', () => {
    const doc: AdfDocument = {
      version: 1,
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'mention', attrs: { text: '@Jane' } }],
        },
      ],
    };

    expect(adfToMarkdown(doc)).toBe('@Jane');
  });
});

describe('mention round-trip', () => {
  it('preserves a named mention through markdown -> adf -> markdown', () => {
    const doc = markdownToAdf('cc @[Ben Sandique|712020:abc-def]');
    expect(adfToMarkdown(doc)).toBe('cc @[Ben Sandique|712020:abc-def]');
  });
});

const ADF_MODULE = fileURLToPath(new URL('../src/jira/adf.ts', import.meta.url));
const CONVERSION_TIMEOUT_MS = 3000;

function markdownToAdfWithTimeout(markdown: string): AdfDocument {
  const script = `import { markdownToAdf } from ${JSON.stringify(ADF_MODULE)};
process.stdout.write(JSON.stringify(markdownToAdf(process.env.MARKDOWN ?? '')));`;
  const result = spawnSync(process.execPath, ['-e', script], {
    env: { ...process.env, MARKDOWN: markdown },
    encoding: 'utf8',
    timeout: CONVERSION_TIMEOUT_MS,
  });
  if (result.error !== undefined || result.status !== 0) {
    throw new Error(
      `markdownToAdf(${JSON.stringify(markdown)}) did not return within ${CONVERSION_TIMEOUT_MS} ms: ${result.error?.message ?? result.stderr}`,
    );
  }
  return JSON.parse(result.stdout) as AdfDocument;
}

function paragraph(text: string): AdfNode {
  return { type: 'paragraph', content: [{ type: 'text', text }] };
}

describe('markdownToAdf lines that start with # but are not headings', () => {
  it('keeps "#4 is the date range" as one paragraph', () => {
    const doc = markdownToAdfWithTimeout('#4 is the date range');
    expect(doc.content).toEqual([paragraph('#4 is the date range')]);
  });

  it('keeps a lone "#" as a paragraph', () => {
    const doc = markdownToAdfWithTimeout('#');
    expect(doc.content).toEqual([paragraph('#')]);
  });

  it('keeps "# " with no heading text as a paragraph', () => {
    const doc = markdownToAdfWithTimeout('# ');
    expect(doc.content).toEqual([paragraph('# ')]);
  });

  it('keeps seven hashes as a paragraph, not a heading', () => {
    const doc = markdownToAdfWithTimeout('####### seven hashes');
    expect(doc.content).toEqual([paragraph('####### seven hashes')]);
  });

  it('joins a "#hashtag" line into the paragraph above it', () => {
    const doc = markdownToAdfWithTimeout('Release notes are out\n#hashtag trending');
    expect(doc.content).toEqual([paragraph('Release notes are out #hashtag trending')]);
  });

  it('still converts "# Title" into a heading', () => {
    const doc = markdownToAdfWithTimeout('# Title');
    expect(doc.content).toEqual([
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Title' }] },
    ]);
  });

  it('still ends a paragraph at a real heading', () => {
    const doc = markdownToAdfWithTimeout('Intro line\n## Details');
    expect(doc.content).toEqual([
      paragraph('Intro line'),
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Details' }] },
    ]);
  });
});
