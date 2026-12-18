import { computed, createModel, signal } from '@preact/signals-core';
import { choose, defineModel, snapshot } from '@preact-bombadil/signals';

export const Cart = createModel((trackPrice = true) => {
  const price = signal(300);
  const quantity = signal(1);
  const total = computed(
    () => quantity.value * (trackPrice ? price.value : price.peek())
  );
  return {
    quantity,
    price,
    total,
    add() {
      quantity.value++;
    },
    remove() {
      if (quantity.value > 0) quantity.value--;
    },
    updatePrice(cents: number) {
      price.value = cents;
    }
  };
});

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
