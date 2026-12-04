import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import api from '../api/axios';
import { getImageUrl, getPlaceholderImage } from '../utils/imageHelper';
import './Cart.css';

const money = (value) => `₹${Number(value || 0).toLocaleString('en-IN')}`;

function Cart() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: cart, isLoading, error } = useQuery({ queryKey: ['cart'], queryFn: async () => (await api.get('/cart')).data });

  const removeFromCartMutation = useMutation({
    mutationFn: async (productId) => api.delete(`/cart/${productId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['cart'] }),
    onError: (err) => alert(err.response?.data?.error || 'Failed to remove item'),
  });

  const placeOrderMutation = useMutation({
    mutationFn: async () => (await api.post('/orders', { paymentMethod: 'Cash on Delivery' })).data,
    onSuccess: (order) => {
      queryClient.invalidateQueries({ queryKey: ['cart'] });
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      order?.items?.forEach((item) => {
        const id = typeof item.product === 'string' ? item.product : item.product?._id;
        if (id) queryClient.invalidateQueries({ queryKey: ['product', id] });
      });
      window.dispatchEvent(new Event('orderPlaced'));
      navigate('/orders', { state: { justPlaced: true } });
    },
    onError: (err) => alert(err.response?.data?.error || 'Failed to place order. Please try again.'),
  });

  const subtotal = cart?.items?.reduce((sum, item) => sum + Number(item.product?.price || 0) * item.quantity, 0) || 0;
  const shipping = subtotal > 500 ? 0 : 50;
  const total = subtotal + shipping;
  const itemCount = cart?.items?.reduce((sum, item) => sum + item.quantity, 0) || 0;

  if (isLoading) return <div className="loading">Preparing your cart…</div>;
  if (error) return <div className="cart-page"><div className="error-message">Failed to load cart. Please refresh the page.</div></div>;

  return (
    <div className="cart-page commerce-page">
      <div className="page-kicker">YOUR BAG</div>
      <div className="cart-title-row"><div><h1>Shopping cart</h1><p>Review your picks before checking out.</p></div><Link to="/products" className="text-link">← Continue shopping</Link></div>
      {!cart?.items?.length ? (
        <div className="empty-cart commerce-surface"><div className="empty-cart-art">🛍️</div><h2>Your cart is taking a little break</h2><p>Find something you'll love and it will show up here.</p><button onClick={() => navigate('/products')} className="commerce-button">Explore products <span>→</span></button></div>
      ) : (
        <div className="cart-container">
          <section className="cart-items commerce-surface">
            <div className="cart-list-heading"><strong>Your items</strong><span>{itemCount} item{itemCount === 1 ? '' : 's'}</span></div>
            {cart.items.map((item) => (
              <article key={item._id} className="cart-item">
                <img src={getImageUrl(item.product?.image) || getPlaceholderImage(160, 160)} alt={item.product?.name || 'Product'} loading="lazy" decoding="async" onError={(e) => { e.currentTarget.src = getPlaceholderImage(160, 160); }} />
                <div className="item-details"><span className="item-category">{item.product?.category || 'PRODUCT'}</span><h3>{item.product?.name || 'Unavailable product'}</h3><p className="item-price">{money(item.product?.price)} <span>each</span></p><p className="item-quantity">Quantity: {item.quantity}</p></div>
                <div className="item-actions"><strong className="item-total">{money((item.product?.price || 0) * item.quantity)}</strong><button onClick={() => removeFromCartMutation.mutate(item.product._id)} className="btn-remove" disabled={removeFromCartMutation.isPending}>Remove</button></div>
              </article>
            ))}
            <div className="cart-trust-note"><span>🔒</span><div><strong>Secure checkout</strong><p>Your order is processed through our protected application.</p></div></div>
          </section>
          <aside className="cart-summary commerce-surface">
            <div className="summary-topline">ORDER SUMMARY</div><h2>Almost yours.</h2>
            <div className="summary-row"><span>Subtotal ({itemCount} items)</span><strong>{money(subtotal)}</strong></div>
            <div className="summary-row"><span>Shipping</span><strong>{shipping === 0 ? <span className="free-shipping">FREE</span> : money(shipping)}</strong></div>
            {subtotal <= 500 && <div className="shipping-hint">Add {money(501 - subtotal)} more for free shipping.</div>}
            <div className="summary-row total"><span>Total payable</span><strong>{money(total)}</strong></div>
            <p className="tax-note">Final amount includes the shipping charge shown above.</p>
            <button onClick={() => placeOrderMutation.mutate()} className="commerce-button checkout-button" disabled={placeOrderMutation.isPending}>{placeOrderMutation.isPending ? 'Placing order…' : 'Place order'} <span>→</span></button>
            <div className="payment-note"><span>COD</span> Cash on delivery</div>
          </aside>
        </div>
      )}
    </div>
  );
}
export default Cart;
