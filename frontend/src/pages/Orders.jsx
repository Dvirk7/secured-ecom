import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import api from '../api/axios';
import './Orders.css';

const money = (value) => `₹${Number(value || 0).toLocaleString('en-IN')}`;
const steps = ['pending', 'confirmed', 'shipped', 'delivered'];

function Orders() {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState('');
  const [invoiceUrl, setInvoiceUrl] = useState('');
  const { data: orders, isLoading, error } = useQuery({ queryKey: ['orders'], queryFn: async () => (await api.get('/orders')).data });
  const invoiceMutation = useMutation({
    mutationFn: async (orderId) => (await api.post(`/orders/${orderId}/invoice-link`)).data,
    onSuccess: (data) => { setNotice(data.message); setInvoiceUrl(data.invoiceUrl); },
    onError: (err) => { setNotice(err.response?.data?.error || 'Could not generate invoice link.'); if (err.response?.data?.invoiceUrl) setInvoiceUrl(err.response.data.invoiceUrl); },
  });
  const cancelMutation = useMutation({
    mutationFn: async (orderId) => (await api.patch(`/orders/${orderId}/cancel`)).data,
    onSuccess: () => { setNotice('Order cancelled and stock restored.'); queryClient.invalidateQueries({ queryKey: ['orders'] }); queryClient.invalidateQueries({ queryKey: ['products'] }); queryClient.invalidateQueries({ queryKey: ['product'] }); },
    onError: (err) => setNotice(err.response?.data?.error || 'Could not cancel order.'),
  });

  if (isLoading) return <div className="loading">Loading your orders…</div>;
  if (error) return <div className="orders-page"><div className="error-message">Unable to load orders right now.</div></div>;

  return (
    <div className="orders-page commerce-page">
      <div className="page-kicker">YOUR ACCOUNT</div><div className="orders-title-row"><div><h1>My orders</h1><p>Every order, from confirmation to your doorstep.</p></div><div className="orders-count">{orders?.length || 0}<span> orders</span></div></div>
      {notice && <div className="order-notice" role="status"><span>{notice} {invoiceUrl && <a href={invoiceUrl} target="_blank" rel="noreferrer">Open secure invoice ↗</a>}</span><button onClick={() => { setNotice(''); setInvoiceUrl(''); }} aria-label="Dismiss">×</button></div>}
      {!orders?.length ? <div className="no-orders commerce-surface"><div className="empty-cart-art">📦</div><h2>No orders yet</h2><p>Your next favourite find is waiting.</p><a href="/products" className="commerce-button">Start exploring <span>→</span></a></div> : (
        <div className="orders-list">
          {orders.map((order) => {
            const subtotal = order.subtotal ?? order.items?.reduce((sum, item) => sum + Number(item.price || item.product?.price || 0) * item.quantity, 0) ?? order.totalPrice;
            const shipping = order.shippingFee ?? Math.max(0, Number(order.totalPrice || 0) - Number(subtotal || 0));
            const currentStep = steps.indexOf(order.status);
            return <article key={order._id} className="order-card commerce-surface">
              <div className="order-header"><div><span className="order-reference">ORDER #{order._id.slice(-8).toUpperCase()}</span><h3>{new Date(order.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</h3></div><span className={`status-badge ${order.status}`}>{order.status}</span></div>
              <div className="order-progress" aria-label={`Order status ${order.status}`}>
                {steps.map((step, index) => <div key={step} className={`progress-step ${order.status !== 'cancelled' && currentStep >= index ? 'complete' : ''}`}><span className="progress-dot">{order.status !== 'cancelled' && currentStep > index ? '✓' : index + 1}</span><span>{step === 'pending' ? 'Placed' : step[0].toUpperCase() + step.slice(1)}</span></div>)}
              </div>
              <div className="order-items">{order.items?.map((item, index) => <div key={item._id || index} className="order-item"><div className="item-info"><h4>{item.product?.name || 'Product'}</h4><p>Qty {item.quantity} × {money(item.price || item.product?.price)}</p></div><strong className="item-price">{money(Number(item.price || item.product?.price || 0) * item.quantity)}</strong></div>)}</div>
              <div className="order-bottom"><div className="order-breakdown"><div><span>Subtotal</span><strong>{money(subtotal)}</strong></div><div><span>Shipping</span><strong>{shipping === 0 ? 'FREE' : money(shipping)}</strong></div><div className="order-total"><span>Total paid / payable</span><strong>{money(order.totalPrice || subtotal + shipping)}</strong></div></div><div className="order-actions"><button className="invoice-button" onClick={() => invoiceMutation.mutate(order._id)} disabled={invoiceMutation.isPending}>{invoiceMutation.isPending ? 'Preparing…' : '↧ Generate invoice'}</button>{['pending', 'confirmed'].includes(order.status) && <button className="cancel-order-button" onClick={() => { if (window.confirm('Cancel this order?')) cancelMutation.mutate(order._id); }} disabled={cancelMutation.isPending}>Cancel order</button>}</div></div>
              <p className="invoice-help">Open the secure invoice to print or save it as a PDF. SMS delivery is planned as a future enhancement.</p>
            </article>;
          })}
        </div>
      )}
    </div>
  );
}
export default Orders;
