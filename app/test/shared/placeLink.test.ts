// リンクの場所（#/S-012 など）：読む・ID の行き先・開けないものの理由・URL（開けないものには作らない）。
import { describe, expect, test } from 'vitest';
import { hashOf, idTarget, linker, parseHash, parsePlace, unopenable } from '../../src/shared/placeLink';
import {
  A_FLOW,
  A_OLD,
  D_LATE_NEXT,
  D_MAIL_OK,
  I_LATE_FEE,
  I_NOTICE,
  M_ASK,
  message,
  S_BACKLOG,
  S_QA,
  S_SLACK,
  sampleView,
} from '../web/sample';

describe('リンクの場所', () => {
  test('ID か画面の名前だけを読む。`#/` で始まらない・余分な文字のあるものは読まない', () => {
    expect(parseHash(hashOf('S-001'))).toEqual({ kind: 'id', id: 'S-001', of: 'thread' });
    expect(parseHash('#/report')).toEqual({ kind: 'page', page: 'report' });
    for (const hash of ['', '#', '#S-001', '#/', '#/S-001/x', '#/S-1', '#/R-001', '#/__proto__', '#/%53-001'])
      expect(parseHash(hash)).toBeNull();
    expect(parsePlace('M-12345')).toMatchObject({ of: 'message' });
  });

  test('行き先：発言はその発言・決定は根拠の発言（無ければスレッド、スレッドも無ければ論点）・資料への問いは資料', () => {
    const view = sampleView();
    expect(idTarget(view, 'M-0002')).toEqual({ kind: 'thread', thread: S_BACKLOG, message: 'M-0002' });
    expect(idTarget(view, D_MAIL_OK)).toEqual({ kind: 'thread', thread: S_QA, message: 'M-0003' });
    expect(idTarget(view, D_LATE_NEXT)).toEqual({ kind: 'thread', thread: S_SLACK, message: null });
    // 根拠のスレッドを削除した：論点へ
    const cut = { ...view, threads: view.threads.filter((t) => t.id !== S_SLACK) };
    expect(idTarget(cut, D_LATE_NEXT)).toEqual({ kind: 'issue', issue: I_LATE_FEE });
    const asked = { ...view, asks: [message(20, null, I_NOTICE, 'ask', 'この図は？', { material: A_FLOW })] };
    expect(idTarget(asked, 'M-0020')).toEqual({ kind: 'material', material: A_FLOW });
  });

  test('開けないもの（無い・削除した・案件の全体の問い）には URL を作らず、理由を分ける', () => {
    const view = sampleView();
    const link = linker(view, 'http://127.0.0.1:4310');
    expect(link(I_NOTICE)).toBe('http://127.0.0.1:4310/#/I-001');
    for (const id of ['S-099', A_OLD, M_ASK]) expect(link(id)).toBeUndefined();
    expect(unopenable(view, A_OLD)).toContain('削除したもの');
    expect(unopenable(view, 'S-099')).toContain('開けません');
  });
});
