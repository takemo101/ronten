// 資料のタブ：論点・人からもらった資料を AI が Markdown にした写しと、AI が案件の発言・決定・資料からまとめた資料（考えの材料・参考。
// どちらも決定の根拠にはしない）を、一覧で選んで読む。
//   一覧：題・元（パス／説明）・関わる論点・種類の印（写し・AI がまとめた）・更新・人が直した印。論点と文字で絞る。隠したものは下に畳む。
//   読む画面：頭に題・元・論点（押すとその論点へ）・更新とだれが書いたか・種類の注記。本文の前に「もとにしたもの」（まとめた資料：
//   発言・決定・資料。押すとそこへ）と「添付されたメッセージ」（押すとスレッドのその発言へ・外す）。見出しが多ければ目次。
//   本文は Markdown（図（Mermaid・draw.io）・表・数式も）。
//   直す：一覧を畳み、エディタとプレビューを並べて同期して見る（MaterialEditor.tsx）。保存で edit_material（AI は次に読み直す）。
//   隠す・戻す（hide_material・unhide_material）。
//   論点の欄の「資料」から開いたときは、頭に「← 論点」。
// 広い幅では「一覧｜読む画面」の 2 列、狭い幅（〜760px）では 1 つずつ（← で一覧へ）。AI に聞く欄は、ほかの画面と同じシート（対象に「この資料」）。
// 主ボタン（塗り）は直しているときの「保存」だけ。図の拡大の頭には、資料の題を添える（DocTitleContext）。
// 置き場：一覧と資料のカードは MaterialList.tsx、読む画面は MaterialReader.tsx、本文と目次は MaterialBody.tsx、
// 論点の欄の「資料」の節は IssueMaterials.tsx、直す画面は MaterialEditor.tsx。
import { useState } from 'react';
import type { View } from '../../shared/model';
import { useRonten } from '../context';
import { materialOf } from '../names';
import { MaterialList } from './MaterialList';
import { MaterialReader } from './MaterialReader';

export function MaterialsPage({ view }: { readonly view: View }) {
  const opened = useRonten((s) => s.material);
  const material = materialOf(view, opened);
  /** 直している資料（直している間は一覧を畳む） */
  const [editing, setEditing] = useState<string | null>(null);
  const editingThis = material !== null && editing === material.id;
  return (
    <div className="mats" data-pane={material ? 'read' : 'list'} data-editing={editingThis ? '' : undefined}>
      <MaterialList view={view} current={material?.id ?? null} />
      <section className="mat-read" aria-label="資料を読む">
        {material ? (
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
    </div>
  );
}
