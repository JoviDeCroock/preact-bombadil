import { autoModel } from '@preact-bombadil/signals';
import { Cart } from './cart.js';

export default autoModel({
  create: () => new Cart(),
  inputs: { updatePrice: [[0], [125], [300]] },
  when: { remove: cart => cart.quantity.peek() > 0 },
  properties: {
    totalMatches: cart => cart.total.peek() === cart.quantity.peek() * cart.price.peek()
  }
});
