// 論点の欄の「資料」の節：その論点に関わる資料（隠したものは除く）。押すと資料のタブの読む画面（頭に「← 論点」）。
import type { IssueId } from '../../shared/ids';
import type { View } from '../../shared/model';
import { useRontenStore } from '../context';
import { MaterialCard } from './MaterialList';

export function IssueMaterials({ view, issue }: { readonly view: View; readonly issue: IssueId }) {
  const store = useRontenStore();
  const list = view.materials.filter((m) => !m.hidden && m.issues.includes(issue));
  if (list.length === 0) return null;
  return (
    <section className="part" aria-label="資料">
      <p className="part-h">
        資料 <span className="num muted">{list.length}</span>
        <span className="small muted">AI が写した・まとめた資料</span>
      </p>
      <ul className="plain-list tight">
        {list.map((m) => (
          <li key={m.id}>
            <MaterialCard
              view={view}
              material={m}
              issues={false}
              onOpen={() => store.getState().openMaterial(m.id, issue)}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
