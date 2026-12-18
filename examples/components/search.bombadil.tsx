import { useEffect, useState } from 'preact/hooks';
import { choose, defineComponent, requests } from 'preact-bombadil';

interface Props {
  query: string;
  load: (query: string) => Promise<string>;
  ignoreStale: boolean;
}

function Search({ query, load, ignoreStale }: Props) {
  const [result, setResult] = useState('');
  useEffect(() => {
    setResult('');
    let current = true;
    if (query) {
      load(query).then(
        value => {
          if (current || !ignoreStale) setResult(value);
        },
        () => {
          if (current || !ignoreStale) setResult('Unavailable');
        }
      );
    }
    return () => {
      current = false;
    };
  }, [query, load, ignoreStale]);
  return <output>{result}</output>;
}

export function searchScenario(ignoreStale: boolean) {
  return defineComponent({
    props: () => ({ query: '', api: requests<string, string>() }),
    render: ({ query, api }) => (
      <Search query={query} load={api.send} ignoreStale={ignoreStale} />
    ),
    actions: ({ props: { api, query }, setProps }) => ({
      search:
        api.pending.length < 3 &&
        choose(
          ['pre', 'preact', 'signals'].filter(term => term !== query),
          term => setProps({ query: term })
        ),
      respond: choose(api.pending, ({ id, input }) => api.resolve(id, input)),
      fail: choose(api.pending, ({ id }) => api.reject(id, Error('Unavailable')))
    }),
    properties: {
      currentResultsOnly({ props, screen }) {
        const result = screen.getByRole('status').textContent;
        return (
          !result ||
          result === 'Unavailable' ||
          result === props.query ||
          `Showing ${result} for ${props.query}`
        );
      }
    }
  });
}
export default searchScenario(true);
