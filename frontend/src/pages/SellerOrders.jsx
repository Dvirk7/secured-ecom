import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../api/axios';
import './Seller.css';

function SellerOrders() {
  const queryClient = useQueryClient();

  const { data: orders, isLoading, error } = useQuery({
    queryKey: ['seller-orders'],
    queryFn: async () => {
      const response = await api.get('/seller/orders');
      return response.data;
    },
  });

  const updateStatusMutation = useMutation({
    mutationFn: async ({ orderId, status }) => {
      const response = await api.patch(`/seller/orders/${orderId}/status`, { status });
      return response.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['seller-orders'] });
      alert('✅ Order status updated successfully!');
    },
    onError: (error) => {
      const errorMsg = error.response?.data?.error || 'Failed to update order status';
      alert('❌ ' + errorMsg);
    },
  });

  const handleStatusChange = (orderId, newStatus) => {
    if (window.confirm(`Are you sure you want to change the status to "${newStatus}"?`)) {
      updateStatusMutation.mutate({ orderId, status: newStatus });
    }
  };

  const getStatusColor = (status) => {
    const colors = {
      pending: '#f59e0b',
      confirmed: '#3b82f6',
      shipped: '#8b5cf6',
      delivered: '#10b981',
      cancelled: '#ef4444',
    };
    return colors[status] || '#6b7280';
  };

  if (isLoading) return <div className="loading">Loading orders...</div>;
  if (error) return <div className="error">Failed to load orders</div>;

  return (
    <div className="seller-page">
      <h1>Order Management</h1>

      {!orders || orders.length === 0 ? (
        <div className="empty-state">
          <p>No orders yet</p>
        </div>
      ) : (
        <div className="orders-container">
          {orders.map((order) => (
            <div key={order._id} className="order-card seller-order-card">
              <div className="order-header">
                <div>
                  <h3>Order #{order._id.slice(-8)}</h3>
                  <p className="order-date">
                    {new Date(order.createdAt).toLocaleDateString('en-IN', {
                      year: 'numeric',
                      month: 'long',
                      day: 'numeric',
                    })}
                  </p>
                </div>
                <div className="order-status" style={{ backgroundColor: getStatusColor(order.status) }}>
                  {order.status.toUpperCase()}
                </div>
              </div>

              <div className="order-customer">
                <p><strong>Customer:</strong> {order.user?.name || 'Unknown'}</p>
                <p><strong>Phone:</strong> {order.user?.phone || 'N/A'}</p>
                <p><strong>Address:</strong> {order.shippingAddress || 'N/A'}</p>
              </div>

              <div className="order-items">
                <h4>Items:</h4>
                {order.items.map((item, index) => (
                  <div key={index} className="order-item">
                    <span>{item.product?.name || 'Unknown Product'}</span>
                    <span>Qty: {item.quantity}</span>
                    <span>₹{item.price?.toLocaleString()}</span>
                  </div>
                ))}
              </div>

              <div className="seller-order-pricing">
                <div><span>Subtotal</span><strong>₹{Number(order.subtotal ?? order.items.reduce((sum, item) => sum + Number(item.price || 0) * item.quantity, 0)).toLocaleString('en-IN')}</strong></div>
                <div><span>Shipping</span><strong>{Number(order.shippingFee ?? Math.max(0, Number(order.totalPrice || 0) - Number(order.subtotal ?? order.items.reduce((sum, item) => sum + Number(item.price || 0) * item.quantity, 0)))) === 0 ? 'FREE' : `₹${Number(order.shippingFee ?? Math.max(0, Number(order.totalPrice || 0) - Number(order.subtotal ?? order.items.reduce((sum, item) => sum + Number(item.price || 0) * item.quantity, 0)))).toLocaleString('en-IN')}`}</strong></div>
                <div className="seller-order-grand-total"><span>Customer total</span><strong>₹{Number(order.totalPrice || 0).toLocaleString('en-IN')}</strong></div>
              </div>

              <div className="order-actions">
                {order.status === 'pending' ? (
                  <>
                    <label>Review the items and accept to begin fulfilment:</label>
                    <button className="accept-order-button" onClick={() => handleStatusChange(order._id, 'confirmed')} disabled={updateStatusMutation.isPending}>
                      {updateStatusMutation.isPending ? 'Updating…' : 'Accept order →'}
                    </button>
                  </>
                ) : order.status !== 'delivered' && order.status !== 'cancelled' ? (
                  <>
                    <label htmlFor={`status-${order._id}`}>Update fulfilment:</label>
                    <select id={`status-${order._id}`} value={order.status} onChange={(e) => handleStatusChange(order._id, e.target.value)} disabled={updateStatusMutation.isPending} className="status-select">
                      <option value="confirmed">Confirmed</option>
                      <option value="shipped">Shipped</option>
                      <option value="delivered">Delivered</option>
                    </select>
                  </>
                ) : (
                  <strong className="fulfilment-complete">Fulfilment {order.status}</strong>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default SellerOrders;
