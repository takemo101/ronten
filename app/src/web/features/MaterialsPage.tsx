// 資料のタブ：論点・人からもらった資料を AI が Markdown にした写し・AI が案件の発言・決定・資料からまとめた資料・人が書いた資料
// （考えの材料・参考。どれも決定の根拠にはしない）を、一覧で選んで読む。
//   一覧：題・元（パス／説明）・関わる論点・種類の印（写し・AI がまとめた・人が書いた）・更新・人が直した印。論点と文字で絞る。
//   一覧の頭の「＋ 資料を書く」：題と論点を決め（MaterialDialog.tsx）、エディタで本文を書いて保存（add_material）。
//   読む画面：頭に題・元・論点（押すとその論点へ）・更新とだれが書いたか・種類の注記。本文の前に「もとにしたもの」（まとめた資料：
//   発言・決定・資料。押すとそこへ）と「添付されたメッセージ」（押すとスレッドのその発言へ・外す）。見出しが多ければ目次。
//   本文は Markdown（図（Mermaid・draw.io）・表・数式も）。
//   直す：一覧を畳み、エディタとプレビューを並べて同期して見る（MaterialEditor.tsx）。保存で edit_material（AI は次に読み直す）。
//   読む画面の「…」：題・論点を直す（update_material）・削除（delete_material。元に戻す・「削除したもの」から戻す）。
//   論点の欄の「資料」から開いたときは、頭に「← 論点」。
// 広い幅では「一覧｜読む画面」の 2 列（一覧の幅は境のつまみで変える。覚える）、狭い幅（〜760px）では 1 つずつ（← で一覧へ）。
// AI に聞く欄は、ほかの画面と同じシート（対象に「この資料」）。
// 主ボタン（塗り）は直しているときの「保存」だけ。図の拡大の頭には、資料の題を添える（DocTitleContext）。
// 置き場：一覧と資料のカードは MaterialList.tsx、読む画面は MaterialReader.tsx、本文と目次は MaterialBody.tsx、
// 論点の欄の「資料」の節は IssueMaterials.tsx、直す画面は MaterialEditor.tsx。
import { type CSSProperties, useCallback, useState } from 'react';
import type { View } from '../../shared/model';
import { useRonten, useRontenStore } from '../context';
import { clampSide, matSideDefault, matSideWidthMemory } from '../layout';
import { materialOf } from '../names';
import { Handle } from './Handle';
import { MaterialDialog, type MaterialMeta } from './MaterialDialog';
import { MaterialEditor } from './MaterialEditor';
import { MaterialList } from './MaterialList';
import { MaterialReader } from './MaterialReader';

export function MaterialsPage({ view }: { readonly view: View }) {
  const store = useRontenStore();
  const opened = useRonten((s) => s.material);
  const material = materialOf(view, opened);
  /** 直している資料（直している間は一覧を畳む） */
  const [editing, setEditing] = useState<string | null>(null);
  /** 書く資料：題と論点を決めているところ（ask）か、本文を書いているところ（write） */
  const [writing, setWriting] = useState<
    { readonly step: 'ask' } | { readonly step: 'write'; readonly meta: MaterialMeta } | null
  >(null);
  const writeMeta = writing?.step === 'write' ? writing.meta : null;
  const editingThis = (material !== null && editing === material.id) || writeMeta !== null;
  const add = useCallback(
    async (text: string) => {
      if (!writeMeta) return false;
      const before = new Set(store.getState().view?.materials.map((m) => m.id));
      const done = await store
        .getState()
        .run({ op: 'add_material', title: writeMeta.title, issues: [...writeMeta.issues], text });
      const added = store.getState().view?.materials.find((m) => !before.has(m.id));
      if (done && added) store.getState().openMaterial(added.id);
      return done;
    },
    [store, writeMeta],
  );
  /** 一覧の幅（px。null は既定） */
  const [sideWidth, setSideWidth] = useState<number | null>(() => matSideWidthMemory.recall());
  const style = (sideWidth === null ? {} : { '--mat-side-w': `${sideWidth}px` }) as CSSProperties;
  return (
    <div
      className="mats"
      data-pane={material || writeMeta ? 'read' : 'list'}
      data-editing={editingThis ? '' : undefined}
      style={style}
    >
      <MaterialList view={view} current={material?.id ?? null} onWrite={() => setWriting({ step: 'ask' })} />
      <Handle
        label="一覧の幅"
        width={() => sideWidth ?? matSideDefault()}
        set={(w) => {
          const next = w === null ? null : clampSide(w);
          matSideWidthMemory.remember(next);
          setSideWidth(next);
        }}
        className="mat-handle"
      />
      <section className="mat-read" aria-label="資料を読む">
        {writeMeta ? (
          <MaterialEditor
            verb="書く"
            onSave={add}
            title={writeMeta.title}
            initial=""
            outline="mat-new"
            onDone={() => setWriting(null)}
          />
        ) : material ? (
          <MaterialReader
            key={material.id}
            view={view}
            material={material}
            editing={editingThis}
            setEditing={(on) => setEditing(on ? material.id : null)}
          />
        ) : (
          <p className="guide">一覧から資料を選んでください。</p>
        )}
      </section>
      {writing?.step === 'ask' ? (
        <MaterialDialog
          view={view}
          name="資料を書く"
          submit="本文を書く"
          initial={{ title: '', issues: [] }}
          onSubmit={(meta) => setWriting({ step: 'write', meta })}
          onClose={() => setWriting(null)}
        />
      ) : null}
    </div>
  );
}
