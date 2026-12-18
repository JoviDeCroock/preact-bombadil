import { Cart } from './cart.js';
import { choose, defineModel, snapshot } from '@preact-bombadil/signals';

export function cartScenario(trackPrice: boolean) {
  return defineModel({
    create: () => new Cart(trackPrice),
    actions: cart => ({
      add: cart.add,
      remove: cart.quantity.value > 0 && cart.remove,
      updatePrice: choose([0, 125, 300], cart.updatePrice)
    }),
    properties: {
      nonNegative: cart => cart.quantity.value >= 0,
      totalMatches: cart => {
        const { total, quantity, price } = snapshot(cart);
        return (
          total === quantity * price ||
          `Expected ${quantity} × ${price} cents, received ${total}`
        );
      }
    }
  });
}

export default cartScenario(true);
