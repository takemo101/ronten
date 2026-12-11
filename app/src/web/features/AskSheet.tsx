// 「AI に聞く」（案件の全体）：右から出るシート。全体の問いと答え（古い順）と入力。論点・スレッドについての問いは、その列で聞く。
import type { View } from '../../shared/model';
import { AskList, Composer } from './Messages';
import { Dialog } from './parts';

export function AskSheet({ view, onClose }: { readonly view: View; readonly onClose: () => void }) {
  const asks = view.asks.filter((m) => m.issue === null);
  return (
    <Dialog title="AI に聞く（案件の全体）" variant="sheet" onClose={onClose}>
      {asks.length === 0 ? (
        <p className="small muted">
          案件の全体について AI に聞けます。論点・スレッドについては、その列の入力で聞くと、AI がその場所に答えます。
        </p>
      ) : (
        <AskList view={view} asks={asks} />
      )}
      <Composer view={view} thread={null} issue={null} about="案件の全体" />
    </Dialog>
  );
}
