// @vitest-environment jsdom
// 人：名簿の表・人を足す・直す・だれか分からない発言者を結ぶ（きょうのカードからも）。
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { SATO, SUZUKI, sampleView } from './sample';
import { fakeServer, installBrowserFakes, renderApp } from './support';

beforeEach(() => installBrowserFakes());

function openPeople() {
  const server = fakeServer(sampleView());
  const rendered = renderApp({ view: server.view, server });
  act(() => rendered.store.getState().go('people'));
  return { ...rendered, server, main: screen.getByRole('main', { name: '人' }) };
}

describe('人', () => {
  it('名簿：名前・所属・役割・決裁者・立場・別名・数', () => {
    const { main } = openPeople();
    const rows = within(within(main).getByRole('table')).getAllByRole('row');
    expect(rows).toHaveLength(5);
    expect(rows[3]).toHaveTextContent('山田発注元・生涯学習課・課長・決裁者');
    expect(rows[3]).toHaveTextContent('客先');
    expect(rows[3]).toHaveTextContent('山田 太郎');
  });

  it('人を足す：別名は 1 行に 1 つ。あなた（me）は 2 人目を選べない', async () => {
    const user = userEvent.setup();
    const { main, server } = openPeople();
    await user.click(within(main).getByRole('button', { name: '人を足す' }));
    const form = screen.getByRole('form', { name: '人を足す' });
    expect(within(form).getByRole('option', { name: 'あなた' })).toBeDisabled();
    await user.type(within(form).getByRole('textbox', { name: '名前' }), '高橋');
    await user.type(within(form).getByRole('textbox', { name: '所属' }), '発注元・情報政策課');
    await user.type(within(form).getByRole('textbox', { name: '役割' }), '係長');
    await user.click(within(form).getByRole('checkbox', { name: '決裁者' }));
    await user.type(within(form).getByRole('textbox', { name: /別名/u }), 'takahashi{Enter}高橋 一郎');
    await user.click(within(form).getByRole('button', { name: '足す' }));
    expect(server.ops).toEqual([
      {
        op: 'add_person',
        name: '高橋',
        org: '発注元・情報政策課',
        role: '係長',
        side: 'client',
        decider: true,
        aliases: ['takahashi', '高橋 一郎'],
      },
    ]);
    expect(screen.queryByRole('form', { name: '人を足す' })).toBeNull();
  });

  it('直す：今の値が入っていて、変えた名簿を送る', async () => {
    const user = userEvent.setup();
    const { main, server } = openPeople();
    await user.click(within(main).getByRole('button', { name: '鈴木を直す' }));
    const form = screen.getByRole('form', { name: '人を直す' });
    const role = within(form).getByRole('textbox', { name: '役割' });
    expect(role).toHaveValue('開発リーダー');
    await user.clear(role);
    await user.type(role, 'テックリード');
    await user.click(within(form).getByRole('button', { name: '直す' }));
    expect(server.ops).toEqual([
      {
        op: 'update_person',
        person: SUZUKI,
        name: '鈴木',
        org: '開発会社',
        role: 'テックリード',
        side: 'us',
        decider: false,
        aliases: ['suzuki.k'],
      },
    ]);
  });

  it('だれか分からない発言者を名簿の人に結ぶ・名前を入れて名簿に足す', async () => {
    const user = userEvent.setup();
    const { main, server } = openPeople();
    const unknown = within(main).getByRole('region', { name: 'だれか分からない発言者' });
    expect(unknown).toHaveTextContent('lib-support（2 件・メール 11/27 のメール・Slack #lib-support）');
    const link = within(unknown).getByRole('button', { name: '人に結ぶ' });
    expect(link).toBeDisabled();
    await user.selectOptions(within(unknown).getByRole('combobox'), SATO);
    await user.click(link);
    expect(server.ops).toEqual([{ op: 'link_speaker', name: 'lib-support', person: SATO }]);

    await user.click(within(unknown).getByRole('button', { name: '名簿に足す' }));
    expect(within(screen.getByRole('form', { name: '人を足す' })).getByRole('textbox', { name: '名前' })).toHaveValue(
      'lib-support',
    );
  });
});
