import { cartScenario } from './cart.bombadil.js';

// Deliberate bug. Reading price with peek() loses the computed dependency.
export default cartScenario(false);
