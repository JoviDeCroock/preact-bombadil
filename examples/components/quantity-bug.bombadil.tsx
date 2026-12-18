import { quantityScenario } from './quantity.bombadil.js';

// Deliberate bug. The buttons enforce max, but the parent can lower it after a click.
export default quantityScenario(false);
