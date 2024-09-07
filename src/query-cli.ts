import readline from 'readline';
import { TimeSeriesStore } from './time-series-store';
import { PromQLEngine } from './promql-engine';
import { MatchingEngine } from './matching-engine';

const store = new TimeSeriesStore();
const matcher = new MatchingEngine();
const promql = new PromQLEngine(store, matcher);

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

async function queryPrompt() {
  rl.question('promql> ', async (query) => {
    if (query.toLowerCase() === 'exit' || query.toLowerCase() === 'quit') {
      rl.close();
      return;
    }

    if (query.trim() === '') {
      queryPrompt();
      return;
    }

    try {
      const now = Date.now();
      const results = await promql.query(query, {
        start: now - 300000,
        end: now,
        step: 15000
      });

      if (results.length === 0) {
        console.log('No results\n');
      } else {
        results.forEach((result, i) => {
          console.log(`Result ${i + 1}:`);
          console.log('Metric:', result.metric);
          console.log('Values:');
          result.values.forEach(([ts, val]) => {
            const date = new Date(ts * 1000).toISOString();
            console.log(`  ${date} => ${val}`);
          });
          console.log();
        });
      }
    } catch (error) {
      console.error('Error:', error);
    }

    queryPrompt();
  });
}

console.log('PromQL-lite CLI');
console.log('Type "exit" to quit\n');
queryPrompt();
