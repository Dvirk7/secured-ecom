import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import api from '../api/axios';
import { getImageUrl, getPlaceholderImage } from '../utils/imageHelper';
import './Seller.css';

function SellerDashboard() {
  const queryClient = useQueryClient();
  const [showNotifyModal, setShowNotifyModal] = useState(false);
  const [notifyForm, setNotifyForm] = useState({ title: '', message: '', type: 'promotion' });
  const [notifyLoading, setNotifyLoading] = useState(false);
  const [notifySuccess, setNotifySuccess] = useState('');
  const [notifyError, setNotifyError] = useState('');
  const [productActionError, setProductActionError] = useState('');

  const { data: products = [], isLoading, isError, refetch } = useQuery({
    queryKey: ['seller-products'],
    queryFn: async () => (await api.get('/seller/products')).data,
  });

  const removeProductMutation = useMutation({
    mutationFn: async (productId) => (await api.delete(`/products/${productId}`)).data,
    onSuccess: async () => {
      setProductActionError('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['seller-products'] }),
        queryClient.invalidateQueries({ queryKey: ['products'] }),
        queryClient.invalidateQueries({ queryKey: ['product'] }),
      ]);
    },
    onError: (err) => setProductActionError(err.response?.data?.error || 'Could not remove this product. Please try again.'),
  });

  const handleRemoveProduct = (product) => {
    const confirmed = window.confirm(`Remove "${product.name}" from your active catalogue? It will no longer appear to buyers. Existing order history will be preserved.`);
    if (confirmed) removeProductMutation.mutate(product._id);
  };

  const handleSendNotification = async (e) => {
    e.preventDefault();
    if (!notifyForm.title.trim() || !notifyForm.message.trim()) {
      setNotifyError('Title and message are required');
      return;
    }
    if (notifyForm.message.length > 300) {
      setNotifyError('Message should be under 300 characters');
      return;
    }
    setNotifyLoading(true);
    setNotifyError('');
    try {
      await api.post('/community/notifications', {
        title: notifyForm.title, message: notifyForm.message, type: notifyForm.type,
        targetAudience: 'all', priority: 'medium'
      });
      setNotifySuccess('Notification sent to all buyers!');
      setNotifyForm({ title: '', message: '', type: 'promotion' });
      window.setTimeout(() => {
        setNotifySuccess('');
        setShowNotifyModal(false);
      }, 2000);
    } catch (err) {
      setNotifyError(err.response?.data?.error || 'Failed to send notification');
    } finally {
      setNotifyLoading(false);
    }
  };

  return (
    <div className="seller-dashboard">
      <div className="dashboard-header">
        <div>
          <h1>Seller Dashboard</h1>
          <p className="seller-dashboard-subtitle">Manage your listings, inventory and orders.</p>
        </div>
        <div className="seller-dashboard-actions">
          <button onClick={() => setShowNotifyModal(true)} className="btn btn-notify">🔔 Send Notification</button>
          <Link to="/seller/orders" className="btn btn-secondary">📦 Manage Orders</Link>
          <Link to="/seller/add-product" className="btn btn-primary">+ Add New Product</Link>
        </div>
      </div>

      {showNotifyModal && (
        <div className="modal-overlay" onClick={() => setShowNotifyModal(false)}>
          <div className="modal seller-notify-modal" onClick={(e) => e.stopPropagation()}>
            <h2>🔔 Send Notification to Buyers</h2>
            {notifySuccess && <div className="success-message">{notifySuccess}</div>}
            {notifyError && <div className="error-message">{notifyError}</div>}
            <form onSubmit={handleSendNotification}>
              <div className="form-group">
                <label>Notification Type</label>
                <select value={notifyForm.type} onChange={(e) => setNotifyForm({ ...notifyForm, type: e.target.value })}>
                  <option value="promotion">🏷️ Promotion / Offer</option>
                  <option value="announcement">📢 Announcement</option>
                  <option value="update">📦 Product Update</option>
                  <option value="alert">⚠️ Alert</option>
                </select>
              </div>
              <div className="form-group">
                <label>Title</label>
                <input value={notifyForm.title} onChange={(e) => setNotifyForm({ ...notifyForm, title: e.target.value })} maxLength={100} required />
              </div>
              <div className="form-group">
                <label>Message (max 300 characters)</label>
                <textarea value={notifyForm.message} onChange={(e) => setNotifyForm({ ...notifyForm, message: e.target.value })} maxLength={300} rows={4} required />
                <small>{notifyForm.message.length}/300 characters</small>
              </div>
              <div className="form-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setShowNotifyModal(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={notifyLoading}>{notifyLoading ? 'Sending…' : 'Send to All Buyers'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {productActionError && <div className="error-message" role="alert">{productActionError}</div>}
      <section className="products-table">
        <div className="seller-products-heading">
          <div>
            <h2>My Products</h2>
            <p>Active listings: {products.length}</p>
          </div>
          <button type="button" className="seller-refresh-button" onClick={() => refetch()}>Refresh list</button>
        </div>
        {isLoading ? <div className="loading">Loading products…</div> : isError ? (
          <div className="empty-state">
            <p>Unable to load your products.</p>
            <button className="btn btn-secondary" onClick={() => refetch()}>Try again</button>
          </div>
        ) : products.length === 0 ? (
          <div className="no-products">
            <p>You have no active products. Add a product to make it available to buyers.</p>
            <Link to="/seller/add-product" className="btn btn-primary">Add Your First Product</Link>
          </div>
        ) : (
          <div className="seller-products-table-wrap">
            <table>
              <thead><tr><th>Image</th><th>Name</th><th>Price</th><th>Stock</th><th>Category</th><th>Actions</th></tr></thead>
              <tbody>
                {products.map((product) => (
                  <tr key={product._id}>
                    <td><img src={getImageUrl(product.image) || getPlaceholderImage(50, 50)} alt={product.name} className="product-thumb" onError={(e) => { e.currentTarget.src = getPlaceholderImage(50, 50); }} /></td>
                    <td>{product.name}</td>
                    <td>₹{Number(product.price || 0).toLocaleString('en-IN')}</td>
                    <td>{product.stock}</td>
                    <td>{product.category}</td>
                    <td>
                      <div className="seller-product-actions">
                        <Link to={`/seller/edit-product/${product._id}`} className="btn-edit">Edit</Link>
                        <button type="button" className="btn-danger seller-remove-button" onClick={() => handleRemoveProduct(product)} disabled={removeProductMutation.isPending}>
                          {removeProductMutation.isPending && removeProductMutation.variables === product._id ? 'Removing…' : 'Remove'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export default SellerDashboard;
