// @vitest-environment jsdom
// 表示の密度（ヘッダの「表示」）：選ぶと `<html data-density>` が変わり、このブラウザに覚える。自動は画面の大きさに従い、変わったら追う。
// スマホの幅では、どれを選んでも詰めない。列の既定の幅（layout.ts）は、今の密度に合わせる。
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyDensity, browserDensityMemory, type Density, type DensityMemory } from '../../src/web/density';
import { clampEditor, midDefault } from '../../src/web/layout';
import { sampleView } from './sample';
import { fakeServer, installBrowserFakes, renderApp } from './support';

/** 画面の大きさの偽物：幅・高さを決め、変えると、その media query を見ている所へ change を送る */
function fakeScreen(width: number, height: number) {
  const lists: { readonly query: string; readonly listeners: Set<() => void> }[] = [];
  const screenSize = { width, height };
  /** `(min-width: Npx)`・`(max-width: Npx)`・`(max-height: Npx)` を and と , で組んだものだけを読む */
  const matches = (query: string): boolean =>
    query.split(',').some((part) => {
      const conditions = [...part.matchAll(/\((min|max)-(width|height):\s*(\d+)px\)/gu)];
      return (
        conditions.length > 0 &&
        conditions.every(([, side, axis, px]) => {
          const size = axis === 'width' ? screenSize.width : screenSize.height;
          return side === 'min' ? size >= Number(px) : size <= Number(px);
        })
      );
    });
  window.matchMedia = vi.fn((query: string) => {
    const list = { query, listeners: new Set<() => void>() };
    lists.push(list);
    return {
      get matches() {
        return matches(query);
      },
      media: query,
      addEventListener: (_: string, f: () => void) => list.listeners.add(f),
      removeEventListener: (_: string, f: () => void) => list.listeners.delete(f),
    };
  }) as unknown as typeof window.matchMedia;
  return {
    resize(w: number, h: number) {
      screenSize.width = w;
      screenSize.height = h;
      for (const list of lists) for (const f of list.listeners) f();
    },
    /** 今、見ている所の数 */
    watching: () => lists.reduce((n, l) => n + l.listeners.size, 0),
  };
}

function memoryDensity(initial: Density | null = null): DensityMemory & { saved: Density | null } {
  const memory = {
    saved: initial,
    recall: () => memory.saved,
    remember: (d: Density) => {
      memory.saved = d;
    },
  };
  return memory;
}

const density = () => document.documentElement.dataset.density;

async function choose(label: string) {
  await userEvent.click(screen.getByRole('button', { name: '表示' }));
  const group = screen.getByRole('group', { name: '表示の密度' });
  await userEvent.click(within(group).getByRole('menuitemradio', { name: label }));
}

beforeEach(() => installBrowserFakes());
afterEach(() => {
  delete document.documentElement.dataset.density;
  window.localStorage.clear();
});

describe('表示の密度', () => {
  it('既定は自動：小さい PC の画面（1280×720）では詰め、広い画面（1440×900）に広げると、ふつうに戻る', () => {
    const size = fakeScreen(1280, 720);
    renderApp({ view: sampleView(), server: fakeServer(sampleView()) });
    expect(density()).toBe('compact');
    act(() => size.resize(1440, 900));
    expect(density()).toBe('comfortable');
    // 幅は広いが高さが低い（1600×768）PC も詰める
    act(() => size.resize(1600, 768));
    expect(density()).toBe('compact');
  });

  it('スマホの幅（390px）は、自動でもコンパクトを選んでも詰めない', async () => {
    fakeScreen(390, 844);
    renderApp({ view: sampleView(), server: fakeServer(sampleView()) });
    expect(density()).toBe('comfortable');
    await choose('コンパクト');
    expect(density()).toBe('comfortable');
  });

  it('ヘッダの「表示」で選ぶと当てて覚え、✓ が移る。ふつうを選べば小さい画面でも詰めない', async () => {
    fakeScreen(1366, 768);
    const memory = memoryDensity();
    renderApp({ view: sampleView(), server: fakeServer(sampleView()), densityMemory: memory });
    expect(density()).toBe('compact');

    await choose('ふつう');
    expect(density()).toBe('comfortable');
    expect(memory.saved).toBe('comfortable');

    await userEvent.click(screen.getByRole('button', { name: '表示' }));
    const group = screen.getByRole('group', { name: '表示の密度' });
    expect(within(group).getByRole('menuitemradio', { name: 'ふつう' })).toHaveAttribute('aria-checked', 'true');
    expect(within(group).getByRole('menuitemradio', { name: /自動/ })).toHaveAttribute('aria-checked', 'false');
    // 色のモードも同じメニューのまま選べる
    expect(screen.getByRole('group', { name: '色のモード' })).toBeInTheDocument();
  });

  it('覚えた密度で開く（広い画面でもコンパクトを選んでいれば詰める）', () => {
    fakeScreen(1920, 1080);
    renderApp({ view: sampleView(), server: fakeServer(sampleView()), densityMemory: memoryDensity('compact') });
    expect(density()).toBe('compact');
  });

  it('選び直すと、前の選び方の画面の大きさの見張りをやめる', () => {
    const size = fakeScreen(1280, 720);
    const root = document.documentElement;
    const stop = applyDensity(root, 'auto');
    expect(size.watching()).toBe(1);
    stop();
    expect(size.watching()).toBe(0);
    applyDensity(root, 'comfortable');
    act(() => size.resize(1024, 700));
    expect(density()).toBe('comfortable');
  });

  it('ブラウザに覚えるのは 3 つのどれかだけ（読めない値は自動）', () => {
    const memory = browserDensityMemory();
    expect(memory.recall()).toBeNull();
    memory.remember('compact');
    expect(window.localStorage.getItem('ronten:density')).toBe('compact');
    expect(memory.recall()).toBe('compact');
    window.localStorage.setItem('ronten:density', 'tiny');
    expect(memory.recall()).toBeNull();
  });

  it('列の既定の幅とエディタの最小は、今の密度に合わせる', () => {
    const root = document.documentElement;
    root.dataset.density = 'comfortable';
    expect(midDefault()).toBe(360);
    expect(clampEditor(100, 1000)).toBe(280);
    root.dataset.density = 'compact';
    expect(midDefault()).toBe(320);
    expect(clampEditor(100, 1000)).toBe(240);
    expect(clampEditor(900, 1000)).toBe(720);
  });
});
