// 画面の場所と URL（`#/S-012` など。書き方は shared/placeLink.ts）をつなぐ：場所が変わったら URL を書き、
// URL が変わったら（開いた・戻る・進む・貼った）その場所を開く。サーバーには何も送らない。
import {
  hashOf,
  type IdTarget,
  idTarget,
  type LinkPage,
  type PlaceLink,
  parseHash,
  unopenable,
} from '../shared/placeLink';
import type { RontenState, RontenStore } from './store';

/** 今の場所（ID か画面の名前）。削除などで画面から無くなったものは、1 つ外側（スレッド → 論点 → 一覧）で表す */
export function placeText(s: RontenState): string {
  switch (s.page) {
    case 'issues': {
      if (s.board) return 'board' satisfies LinkPage;
      const { opened, pane } = s;
      if (opened === null || pane === 'list') return 'issues' satisfies LinkPage;
      const thread = pane === 'thread' ? s.view?.threads.find((t) => t.id === s.thread) : undefined;
      if (thread) return thread.messages.some((m) => m.id === s.focus) && s.focus ? s.focus : thread.id;
      if (opened.kind === 'unsorted') return 'unsorted' satisfies LinkPage;
      return s.view?.issues.some((i) => i.id === opened.id) ? opened.id : 'issues';
    }
    case 'materials':
      return s.view?.materials.some((m) => m.id === s.material) && s.material ? s.material : 'materials';
    case 'report':
      return s.reportView === 'map' ? 'map' : 'report';
    case 'home':
    case 'people':
      return s.page;
  }
}

/** ID の行き先を開く */
export function openTarget(s: RontenState, target: IdTarget): void {
  if (target.kind === 'issue') s.openIssue(target.issue);
  else if (target.kind === 'thread') s.openThread(target.thread, target.message);
  else if (target.kind === 'material') s.openMaterial(target.material);
  else s.go('people');
}

/** 画面の名前ごとの開き方 */
const OPEN_PAGE: Readonly<Record<LinkPage, (s: RontenState) => void>> = {
  home: (s) => s.go('home'),
  issues: (s) => s.go('issues'),
  board: (s) => {
    s.go('issues');
    s.setIssuesView('board');
  },
  unsorted: (s) => s.openUnsorted(),
  materials: (s) => {
    s.closeMaterial();
    s.go('materials');
  },
  report: (s) => {
    s.setReportView('list');
    s.go('report');
  },
  map: (s) => {
    s.setReportView('map');
    s.go('report');
  },
  people: (s) => s.go('people'),
};

/** リンクの場所を開く。画面に無い ID なら false（何もしない） */
function open(s: RontenState, link: PlaceLink): boolean {
  if (link.kind === 'page') {
    OPEN_PAGE[link.page](s);
    return true;
  }
  const target = s.view ? idTarget(s.view, link.id) : null;
  if (target) openTarget(s, target);
  return target !== null;
}

/**
 * つなぐ（main が 1 度だけ呼ぶ）。最初の view が届いたら、URL の場所を開く（場所が無ければ、今の場所を URL に書く）。
 * そのあとは、人が場所を移ったら履歴に積み、読み直しで場所が変わった（開いていたものが削除された）だけなら書き換える。
 */
export function startRouting(store: RontenStore, win: Window = window): void {
  /** URL を開いている間は、積まずに最後に 1 度だけ書き換える（D-0007 → 根拠の発言 M-0045 のように、場所の書き方をそろえる） */
  let following = false;
  const write = (how: 'pushState' | 'replaceState') => {
    const hash = hashOf(placeText(store.getState()));
    if (win.location.hash === hash) return;
    try {
      win.history[how](null, '', hash);
    } catch (e) {
      // 単体 HTML を隔離された枠（iframe の srcdoc など）で見ると、URL を書けない。書けなくても画面は動く
      if (!(e instanceof DOMException)) throw e;
    }
  };
  const follow = async (first: boolean) => {
    const { hash } = win.location;
    const link = parseHash(hash);
    if (link !== null) {
      const attempt = () => {
        following = true;
        try {
          return open(store.getState(), link);
        } finally {
          following = false;
        }
      };
      let opened = attempt();
      if (!opened && !first) {
        // 開いたままの画面にリンクを貼った：足したばかりのものは、まだ読んでいないかもしれない
        await store.getState().refresh();
        if (win.location.hash !== hash) return;
        opened = attempt();
      }
      const { view, missLink } = store.getState();
      if (!opened && link.kind === 'id' && view) {
        following = true;
        missLink(
          link.of === 'material' ? 'materials' : link.of === 'person' ? 'people' : 'issues',
          unopenable(view, link.id),
        );
        following = false;
      }
    }
    write('replaceState');
  };
  store.subscribe((s, p) => {
    if (!s.view || following) return;
    if (!p.view) void follow(true);
    else if (placeText(s) !== placeText(p)) write(s.view === p.view ? 'pushState' : 'replaceState');
  });
  win.addEventListener('popstate', () => void follow(false));
  if (store.getState().view) void follow(true);
}
