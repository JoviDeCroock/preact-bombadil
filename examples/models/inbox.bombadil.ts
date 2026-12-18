import { signal } from '@preact/signals-core';
import { choose, defineModel, requests } from '@preact-bombadil/signals';

type Folder = 'work' | 'home';

// A folder name can match again after a round trip. Only the latest refresh
// from the current visit may publish its result.
function inbox(load: (folder: Folder) => Promise<boolean>, guard: boolean) {
  const folder = signal<Folder>('work');
  const unread = signal<boolean | null>(true);
  let generation = 0;
  async function refresh() {
    const current = folder.value;
    const token = ++generation;
    const result = await load(current);
    if (folder.value === current && (!guard || token === generation))
      unread.value = result;
  }
  return {
    folder,
    unread,
    refresh,
    switchFolder() {
      folder.value = folder.value === 'work' ? 'home' : 'work';
      unread.value = null;
      void refresh();
    },
    markRead() {
      generation++;
      unread.value = false;
    }
  };
}

export function inboxScenario(guard = true) {
  return defineModel({
    create() {
      const server = { work: true, home: true };
      const sent = new Map<number, boolean>();
      const api = requests<Folder, boolean>({
        lane: folder => folder,
        onSend: (folder, id) => sent.set(id, server[folder])
      });
      return { server, sent, api, model: inbox(api.send, guard) };
    },
    actions: ({ api, model, sent, server }) => ({
      refresh:
        api.pending.length < 4 &&
        (() => {
          void model.refresh();
        }),
      switchFolder: api.pending.length < 4 && model.switchFolder,
      markRead:
        model.unread.value === true &&
        (() => {
          server[model.folder.value] = false;
          model.markRead();
        }),
      respond: choose(api.lanes, lane => {
        const { id } = api.oldest(lane);
        api.resolve(id, sent.get(id)!);
        sent.delete(id);
      })
    }),
    properties: {
      readStaysRead: ({ model, server }) =>
        server[model.folder.value] || model.unread.value !== true
    }
  });
}

export default inboxScenario();
