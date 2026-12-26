// @vitest-environment jsdom
// 知らせの設定（ヘッダのベルのシートの「知らせ方」）と、一度だけの「知らせを受け取る」の案内：通知はオンにしたときに初めて許可を求め、
// 拒まれたらオンにせず案内する。
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notifier, NotifyMemory, NotifyPermission, NotifySettings } from '../../src/web/notify';
import { SAMPLE_PROJECT, sampleView } from './sample';
import { fakeServer, installBrowserFakes, renderApp } from './support';

beforeEach(() => installBrowserFakes());

/** 知らせの偽物：許可の状態と、求めたときの答えを決められる */
function fakeNotifier(permission: NotifyPermission, answer: NotifyPermission): Notifier & { now: NotifyPermission } {
  const notifier = {
    now: permission,
    heard: vi.fn(),
    unlock: vi.fn(),
    test: vi.fn(async () => true),
    permission: vi.fn(() => notifier.now),
    ask: vi.fn(async () => {
      notifier.now = answer;
      return answer;
    }),
    attention: vi.fn(),
    stop: vi.fn(),
  };
  return notifier;
}

function memoryNotify(): NotifyMemory & { settings: NotifySettings; seen: boolean } {
  const memory = {
    settings: { sound: false, popup: false },
    seen: false,
    recall: () => memory.settings,
    remember: (s: NotifySettings) => {
      memory.settings = s;
    },
    hintSeen: () => memory.seen,
    markHintSeen: () => {
      memory.seen = true;
    },
  };
  return memory;
}

async function openSetup() {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: /^お知らせ/u }));
  const sheet = screen.getByRole('dialog', { name: 'お知らせ' });
  await user.click(within(sheet).getByText(/^知らせ方（音・通知）/u));
  return { user, sheet };
}

describe('知らせの設定', () => {
  it('通知をオンにすると初めて許可を求め、拒まれたらオンにせず、ブラウザの設定で許可するよう案内する', async () => {
    const view = sampleView('live');
    const notifier = fakeNotifier('default', 'denied');
    const memory = memoryNotify();
    const { store } = renderApp({ view, server: fakeServer(view), notifier, notifyMemory: memory });
    const { user, sheet } = await openSetup();

    await user.click(within(sheet).getByRole('checkbox', { name: /通知で知らせる/ }));
    expect(notifier.ask).toHaveBeenCalledTimes(1);
    expect(within(sheet).getByRole('checkbox', { name: /通知で知らせる/ })).not.toBeChecked();
    expect(within(sheet).getByText(/通知がブラウザで止められています/)).toBeInTheDocument();
    expect(store.getState().notify.popup).toBe(false);

    // 音は許可なしでオンにでき、このブラウザに覚える
    await user.click(within(sheet).getByRole('checkbox', { name: '音で知らせる' }));
    expect(notifier.unlock).toHaveBeenCalled();
    expect(memory.settings).toEqual({ sound: true, popup: false });
  });

  it('許可されたら通知がオンになり、試しに鳴らせる', async () => {
    const view = sampleView('live');
    const notifier = fakeNotifier('default', 'granted');
    const memory = memoryNotify();
    renderApp({ view, server: fakeServer(view), notifier, notifyMemory: memory });
    const { user, sheet } = await openSetup();

    await user.click(within(sheet).getByRole('checkbox', { name: /通知で知らせる/ }));
    expect(within(sheet).getByRole('checkbox', { name: /通知で知らせる/ })).toBeChecked();
    expect(memory.settings.popup).toBe(true);
    await user.click(within(sheet).getByRole('button', { name: '試しに鳴らす' }));
    expect(notifier.test).toHaveBeenCalledWith(SAMPLE_PROJECT);
  });

  it('見るだけの画面のベルには、知らせ方を出さない', async () => {
    renderApp({ view: sampleView('static') });
    await userEvent.setup().click(screen.getByRole('button', { name: /^お知らせ/u }));
    expect(within(screen.getByRole('dialog', { name: 'お知らせ' })).queryByText(/^知らせ方/u)).toBeNull();
  });
});

describe('知らせを受け取るの案内', () => {
  it('「きょう」に出し、受け取るで音と通知をオンにして、二度と出さない', async () => {
    const view = sampleView('live');
    const notifier = fakeNotifier('default', 'granted');
    const memory = memoryNotify();
    const { store } = renderApp({ view, server: fakeServer(view), notifier, notifyMemory: memory });
    const hint = screen.getByRole('region', { name: '知らせの案内' });

    await userEvent.setup().click(within(hint).getByRole('button', { name: '知らせを受け取る' }));
    expect(store.getState().notify).toEqual({ sound: true, popup: true });
    expect(memory.seen).toBe(true);
    expect(screen.queryByRole('region', { name: '知らせの案内' })).toBeNull();
  });

  it('閉じたら、開き直しても二度と出さない（何もオンにしない）', async () => {
    const view = sampleView('live');
    const memory = memoryNotify();
    const open = () =>
      renderApp({ view, server: fakeServer(view), notifier: fakeNotifier('default', 'granted'), notifyMemory: memory });
    const first = open();
    await userEvent.setup().click(
      within(screen.getByRole('region', { name: '知らせの案内' })).getByRole('button', {
        name: '知らせの案内を閉じる',
      }),
    );
    expect(screen.queryByRole('region', { name: '知らせの案内' })).toBeNull();
    expect(first.store.getState().notify).toEqual({ sound: false, popup: false });
    first.unmount();
    open();
    expect(screen.queryByRole('region', { name: '知らせの案内' })).toBeNull();
  });
});
