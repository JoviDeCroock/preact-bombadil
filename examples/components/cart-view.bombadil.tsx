import '@preact/signals';
import { defineComponent, choose } from 'preact-bombadil';
import { snapshot, ownModel } from '@preact-bombadil/signals';
import { Cart } from '../models/cart.js';

function CartView({ cart }: { cart: InstanceType<typeof Cart> }) {
  return (
    <>
      <button onClick={cart.add}>Add</button>
      <button disabled={cart.quantity.value === 0} onClick={cart.remove}>
        Remove
      </button>
      <output aria-label="Total cents">{cart.total}</output>
    </>
  );
}

export default defineComponent({
  props: scope => ({ cart: ownModel(scope, new Cart()) }),
  render: props => <CartView {...props} />,
  actions: ({ props, screen, click }) => ({
    add: click(screen.getByRole('button', { name: 'Add' })),
    remove: click(screen.getByRole('button', { name: 'Remove' })),
    price: choose([0, 125, 300], props.cart.updatePrice)
  }),
  properties: {
    viewMatchesModel({ screen, props }) {
      const { price, quantity } = snapshot(props.cart);
      const shown = screen.getByRole('status', { name: 'Total cents' }).textContent;
      return (
        shown === String(quantity * price) ||
        `Expected ${quantity * price} cents, saw ${shown}`
      );
    },
    removeDisabledWhenEmpty({ screen, props }) {
      return (
        screen.getByRole('button', { name: 'Remove' }).matches(':disabled') ===
        (props.cart.quantity.value === 0)
      );
    }
  }
});
