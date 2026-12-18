import { rowsScenario } from './rows.bombadil.js';

// Deliberate bug. The row at an index inherits the previous item's local state.
export default rowsScenario(false);
