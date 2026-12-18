import { computed, createModel, signal } from '@preact/signals-core';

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
