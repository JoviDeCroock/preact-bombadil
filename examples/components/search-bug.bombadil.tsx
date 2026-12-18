import { searchScenario } from './search.bombadil.js';

// Deliberate bug. The previous request may replace the latest results.
export default searchScenario(false);
